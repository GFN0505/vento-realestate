import { describe, expect, it } from 'vitest'
import { CALL_TIMEOUT_MS, createHttpTransport, PAYSTACK_API } from './http'

// The HTTP transport (plan §9) against a stubbed fetch: no request leaves the process. Each
// endpoint's success shape, and how failures map: 401 rejected, 404 not_found, 429 limited with
// Retry-After, 5xx and timeouts unavailable, and a refusal's words cut to 200 characters.

const KEY = `sk_test_${'k'.repeat(40)}`

type Seen = { url: string; init: RequestInit | undefined }

function stub(status: number, body: unknown, headers: Record<string, string> = {}) {
  const seen: Seen[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    seen.push({ url: String(input), init })
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    })
  }
  return { seen, gateway: createHttpTransport({ fetch }).bind(KEY) }
}

const header = (s: Seen, name: string) => new Headers(s.init?.headers).get(name)

const DVA = {
  id: 253,
  account_name: 'VENTO/ADAEZE OKONKWO',
  account_number: '9930000737',
  assigned: true,
  currency: 'NGN',
  active: true,
  bank: { name: 'Wema Bank', id: 20, slug: 'wema-bank' },
  customer: { id: 100110, customer_code: 'CUS_abc123', email: 'adaeze@example.com' },
}

describe('the Paystack HTTP transport', () => {
  it('checks the key with GET /balance, bearer auth, and keeps no balance', async () => {
    const { seen, gateway } = stub(200, {
      status: true,
      message: 'Balances retrieved',
      data: [{ currency: 'NGN', balance: 1700000 }],
    })
    expect(await gateway.checkKey()).toEqual({ ok: true, data: { currencies: ['NGN'] } })
    expect(seen[0]?.url).toBe(`${PAYSTACK_API}/balance`)
    expect(seen[0]?.init?.method).toBe('GET')
    expect(header(seen[0] as Seen, 'authorization')).toBe(`Bearer ${KEY}`)
    expect(seen[0]?.init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('reads the providers', async () => {
    const { seen, gateway } = stub(200, {
      status: true,
      data: [{ provider_slug: 'wema-bank', bank_id: 20, bank_name: 'Wema Bank', id: 5 }],
    })
    expect(await gateway.providers()).toEqual({
      ok: true,
      data: [{ slug: 'wema-bank', bankName: 'Wema Bank', bankId: '20' }],
    })
    expect(seen[0]?.url).toBe(`${PAYSTACK_API}/dedicated_account/available_providers`)
  })

  it('creates a customer with only the fields we send', async () => {
    const { seen, gateway } = stub(200, {
      status: true,
      message: 'Customer created',
      data: { email: 'adaeze@example.com', customer_code: 'CUS_abc123', id: 100110 },
    })
    const out = await gateway.createCustomer({
      email: 'adaeze@example.com',
      firstName: 'Adaeze',
      lastName: 'Okonkwo',
      phone: '+2348031234567',
      metadata: { vento_contact: 'c1' },
    })
    expect(out).toEqual({
      ok: true,
      data: { id: '100110', code: 'CUS_abc123', email: 'adaeze@example.com' },
    })
    expect(seen[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(seen[0]?.init?.body))).toEqual({
      email: 'adaeze@example.com',
      first_name: 'Adaeze',
      last_name: 'Okonkwo',
      phone: '+2348031234567',
      metadata: { vento_contact: 'c1' },
    })
    expect(header(seen[0] as Seen, 'content-type')).toBe('application/json')
  })

  it('creates and lists dedicated accounts', async () => {
    const made = stub(200, { status: true, message: 'NUBAN successfully created', data: DVA })
    const account = {
      id: '253',
      accountNumber: '9930000737',
      accountName: 'VENTO/ADAEZE OKONKWO',
      bankName: 'Wema Bank',
      bankSlug: 'wema-bank',
      active: true,
      customerCode: 'CUS_abc123',
    }
    expect(
      await made.gateway.createDedicatedAccount({
        customer: 'CUS_abc123',
        preferredBank: 'wema-bank',
      }),
    ).toEqual({ ok: true, data: account })
    expect(JSON.parse(String(made.seen[0]?.init?.body))).toEqual({
      customer: 'CUS_abc123',
      preferred_bank: 'wema-bank',
    })
    const listed = stub(200, { status: true, data: [DVA], meta: { total: 1 } })
    expect(await listed.gateway.listDedicatedAccounts({ customer: '100110' })).toEqual({
      ok: true,
      data: [account],
    })
    expect(listed.seen[0]?.url).toBe(
      `${PAYSTACK_API}/dedicated_account?customer=100110&active=true`,
    )
  })

  it('reads a fetched account in both documented shapes', async () => {
    const direct = stub(200, { status: true, data: DVA })
    expect((await direct.gateway.fetchDedicatedAccount('253')).ok).toBe(true)
    expect(direct.seen[0]?.url).toBe(`${PAYSTACK_API}/dedicated_account/253`)
    const nested = stub(200, {
      status: true,
      message: 'Customer retrieved',
      data: {
        customer_code: 'CUS_abc123',
        dedicated_account: {
          id: 253,
          account_name: 'VENTO/ADAEZE OKONKWO',
          account_number: '9930000737',
          active: true,
          provider: { provider_slug: 'wema-bank', bank_id: 20, bank_name: 'Wema Bank', id: 1 },
        },
      },
    })
    expect(await nested.gateway.fetchDedicatedAccount('253')).toMatchObject({
      ok: true,
      data: { accountNumber: '9930000737', bankName: 'Wema Bank', customerCode: 'CUS_abc123' },
    })
  })

  it('maps 401, 404 and 429 with Retry-After', async () => {
    expect(await stub(401, { status: false, message: 'Invalid key' }).gateway.checkKey()).toEqual({
      ok: false,
      kind: 'rejected',
      status: 401,
      message: 'Invalid key',
    })
    expect(
      await stub(404, { status: false, message: 'Customer not found' }).gateway.fetchCustomer('x'),
    ).toMatchObject({ ok: false, kind: 'not_found', status: 404 })
    expect(
      await stub(429, { message: 'Slow down' }, { 'retry-after': '30' }).gateway.providers(),
    ).toMatchObject({ ok: false, kind: 'limited', status: 429, retryAfter: 30 })
  })

  it('maps a 5xx, a body it can’t read and a timeout to unavailable', async () => {
    expect(await stub(503, undefined).gateway.checkKey()).toMatchObject({
      ok: false,
      kind: 'unavailable',
      status: 503,
    })
    expect(await stub(200, { status: true, data: 'odd' }).gateway.checkKey()).toMatchObject({
      ok: false,
      kind: 'unavailable',
    })
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })
    const slow = createHttpTransport({ fetch: hang, timeoutMs: 20 }).bind(KEY)
    expect(await slow.checkKey()).toMatchObject({ ok: false, kind: 'unavailable', status: 0 })
    expect(CALL_TIMEOUT_MS).toBe(8_000)
  })

  it('cuts a refusal’s words to 200 characters, and reads status: false as a refusal', async () => {
    const long = 'x'.repeat(500)
    const out = await stub(400, { status: false, message: long }).gateway.createDedicatedAccount({
      customer: 'c',
      preferredBank: 'test-bank',
    })
    expect(out).toMatchObject({ ok: false, kind: 'refused', status: 400 })
    expect(out.ok === false && out.message.length).toBe(200)
    expect(
      await stub(200, { status: false, message: 'Not allowed' }).gateway.providers(),
    ).toMatchObject({ ok: false, kind: 'refused', message: 'Not allowed' })
  })
})
