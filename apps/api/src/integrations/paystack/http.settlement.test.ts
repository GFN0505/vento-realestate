import { describe, expect, it } from 'vitest'
import { createHttpTransport, PAYSTACK_API } from './http'

// Finance slice 13 (plan §9 "Gateway"): listing settlements and a settlement's transactions
// against a stubbed fetch, so no request leaves the process. Amounts stay integer kobo, the page
// count comes from `meta`, and only references and amounts are kept from each payment.

const KEY = ['sk', 'test', 'k'.repeat(40)].join('_')

function stub(status: number, body: unknown) {
  const seen: string[] = []
  const fetch: typeof globalThis.fetch = async (input) => {
    seen.push(String(input))
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { seen, gateway: createHttpTransport({ fetch }).bind(KEY) }
}

const SETTLEMENT = {
  id: 3090024,
  domain: 'live',
  status: 'success',
  currency: 'NGN',
  integration: 463433,
  total_amount: 49970000,
  effective_amount: 49970000,
  total_fees: 30000,
  total_processed: 50000000,
  deductions: null,
  settlement_date: '2026-12-31T00:00:00.000Z',
  settled_by: null,
  createdAt: '2026-12-30T23:01:00.000Z',
  updatedAt: '2026-12-31T00:01:00.000Z',
}

describe('listing settlements', () => {
  it('asks for successful ones of the main account in the window, a page at a time', async () => {
    const { seen, gateway } = stub(200, {
      status: true,
      data: [SETTLEMENT],
      meta: { pageCount: 3 },
    })
    expect(
      await gateway.listSettlements({
        from: '2026-12-24',
        to: '2026-12-31',
        page: 2,
        perPage: 100,
      }),
    ).toEqual({
      ok: true,
      data: {
        pageCount: 3,
        skipped: 0,
        items: [
          {
            id: '3090024',
            status: 'success',
            currency: 'NGN',
            totalProcessedKobo: '50000000',
            totalFeesKobo: '30000',
            totalAmountKobo: '49970000',
            effectiveAmountKobo: '49970000',
            deductionsKobo: null,
            settlementDate: '2026-12-31T00:00:00.000Z',
            domain: 'live',
          },
        ],
      },
    })
    expect(seen[0]).toBe(
      `${PAYSTACK_API}/settlement?from=2026-12-24&to=2026-12-31&status=success&subaccount=none&perPage=100&page=2`,
    )
  })

  it('says nothing of pages without meta, and skips a record with a fractional kobo', async () => {
    const one = stub(200, { status: true, data: [] })
    expect(
      await one.gateway.listSettlements({
        from: '2026-12-24',
        to: '2026-12-31',
        page: 1,
        perPage: 100,
      }),
    ).toEqual({ ok: true, data: { items: [], pageCount: null, skipped: 0 } })
    // One record in a shape we don't read is skipped and counted; the rest of the page stands.
    const bad = stub(200, {
      status: true,
      data: [{ ...SETTLEMENT, id: 1, total_amount: 499.5 }, SETTLEMENT],
    })
    const r = await bad.gateway.listSettlements({
      from: '2026-12-24',
      to: '2026-12-31',
      page: 1,
      perPage: 100,
    })
    expect(r).toMatchObject({ ok: true, data: { skipped: 1, items: [{ id: '3090024' }] } })
  })

  it('maps a 401 to rejected and a 429 to limited', async () => {
    const input = { from: '2026-12-24', to: '2026-12-31', page: 1, perPage: 100 }
    expect(
      await stub(401, { status: false, message: 'Invalid key' }).gateway.listSettlements(input),
    ).toMatchObject({
      ok: false,
      kind: 'rejected',
    })
    expect(
      await stub(429, { status: false, message: 'Slow down' }).gateway.listSettlements(input),
    ).toMatchObject({
      ok: false,
      kind: 'limited',
    })
  })
})

describe('a settlement’s transactions', () => {
  it('keeps the reference and amounts only, never the customer', async () => {
    const { seen, gateway } = stub(200, {
      status: true,
      data: [
        {
          id: 4099260516,
          reference: 'T7c1a0b2d3e4f',
          amount: 50000000,
          requested_amount: 50000000,
          fees: 30000,
          currency: 'ngn',
          customer: { email: 'adaeze@example.com', customer_code: 'CUS_abc' },
          authorization: { last4: '4081' },
        },
      ],
      meta: { pageCount: 1 },
    })
    const r = await gateway.listSettlementTransactions('3090024', { page: 1, perPage: 100 })
    expect(r).toEqual({
      ok: true,
      data: {
        pageCount: 1,
        skipped: 0,
        items: [
          {
            reference: 'T7c1a0b2d3e4f',
            amountKobo: '50000000',
            requestedAmountKobo: '50000000',
            feesKobo: '30000',
            currency: 'NGN',
          },
        ],
      },
    })
    expect(JSON.stringify(r)).not.toContain('example.com')
    expect(seen[0]).toBe(`${PAYSTACK_API}/settlement/3090024/transactions?perPage=100&page=1`)
  })
})
