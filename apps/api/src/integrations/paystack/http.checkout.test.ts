import { describe, expect, it } from 'vitest'
import type { InitializeInput } from './gateway'
import { createHttpTransport, PAYSTACK_API } from './http'

// Finance slice 12 PR 2 (plan §9 "Gateway"): Initialize and the dedicated account requery against
// a stubbed fetch, so no request leaves the process. The amount goes as kobo digits in a string,
// the metadata as a JSON string (Paystack's "stringified JSON"), our reference unchanged; a
// failure maps as every other call does.

const KEY = ['sk', 'test', 'k'.repeat(40)].join('_')

type Seen = { url: string; method: string; body: unknown; auth: string | null }

function stub(status: number, body: unknown) {
  const seen: Seen[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    seen.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      auth: headers.get('authorization'),
    })
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { seen, gateway: createHttpTransport({ fetch }).bind(KEY) }
}

const REF = 'vnt-01940000-0000-7000-8000-000000000001'
const INPUT: InitializeInput = {
  email: 'adaeze@example.com',
  amountKobo: '247916700',
  currency: 'NGN',
  reference: REF,
  callbackUrl: 'https://app.example.com/pay/abcDEF0123456789abcdef/done',
  metadata: {
    vento_checkout: '01940000-0000-7000-8000-000000000001',
    vento_subscription: '01940000-0000-7000-8000-0000000000aa',
  },
  channels: ['card', 'bank_transfer', 'ussd'],
}

describe('Initialize a transaction', () => {
  it('posts kobo as digits, our reference, the callback and the metadata as a JSON string', async () => {
    const { seen, gateway } = stub(200, {
      status: true,
      message: 'Authorization URL created',
      data: {
        authorization_url: 'https://checkout.paystack.com/0peioxfhpn',
        access_code: '0peioxfhpn',
        reference: REF,
      },
    })
    expect(await gateway.initializeTransaction(INPUT)).toEqual({
      ok: true,
      data: { authorizationUrl: 'https://checkout.paystack.com/0peioxfhpn', reference: REF },
    })
    const [call] = seen
    expect(call?.url).toBe(`${PAYSTACK_API}/transaction/initialize`)
    expect(call?.method).toBe('POST')
    expect(call?.auth).toBe(`Bearer ${KEY}`)
    expect(call?.body).toEqual({
      email: 'adaeze@example.com',
      amount: '247916700',
      currency: 'NGN',
      reference: REF,
      callback_url: INPUT.callbackUrl,
      metadata: JSON.stringify(INPUT.metadata),
      channels: ['card', 'bank_transfer', 'ussd'],
    })
    // Exactly ₦2,479,167.00: kobo digits, never a float.
    expect(typeof (call?.body as { amount?: unknown } | undefined)?.amount).toBe('string')
  })

  it('maps a refusal (a duplicate reference) and an unreadable answer as failures', async () => {
    const dup = stub(400, { status: false, message: 'Duplicate Transaction Reference' })
    expect(await dup.gateway.initializeTransaction(INPUT)).toMatchObject({
      ok: false,
      status: 400,
    })
    const odd = stub(200, { status: true, data: { access_code: 'x' } })
    expect(await odd.gateway.initializeTransaction(INPUT)).toMatchObject({ ok: false })
  })
})

describe('Requery a dedicated account', () => {
  it('asks with the account, the bank slug and the day, and reads a plain yes', async () => {
    const { seen, gateway } = stub(200, {
      status: true,
      message:
        'We are checking the status of your transfer. We will send you a notification once your transfer is completed',
    })
    expect(
      await gateway.requeryDedicatedAccount({
        accountNumber: '9930000702',
        providerSlug: 'wema-bank',
        date: '2026-12-30',
      }),
    ).toEqual({ ok: true, data: { queued: true } })
    const [call] = seen
    expect(call?.method).toBe('GET')
    expect(call?.url).toBe(
      `${PAYSTACK_API}/dedicated_account/requery?account_number=9930000702&provider_slug=wema-bank&date=2026-12-30`,
    )
  })

  it('maps Paystack down as a failure', async () => {
    const { gateway } = stub(503, { status: false, message: 'Service unavailable' })
    expect(
      await gateway.requeryDedicatedAccount({
        accountNumber: '9930000702',
        providerSlug: 'wema-bank',
        date: '2026-12-30',
      }),
    ).toMatchObject({ ok: false })
  })
})
