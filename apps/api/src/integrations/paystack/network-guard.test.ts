import { request as httpRequest } from 'node:http'
import { get as httpsGet, request as httpsRequest } from 'node:https'
import { describe, expect, it } from 'vitest'
import { createHttpTransport } from './http'
import { paystackFailure, paystackOk, scriptedGateway } from './scripted'

// No test ever calls Paystack (plan §9; decision 0087): setup-env.ts fails any request that
// leaves this machine, so the HTTP transport with the real fetch can't reach api.paystack.co.

describe('the test network guard', () => {
  it('stops a request to Paystack before it leaves, naming the host', async () => {
    await expect(fetch('https://api.paystack.co/balance')).rejects.toThrow(
      'A test tried to reach api.paystack.co. Inject a fake PaystackGateway.',
    )
    const real = createHttpTransport().bind(`sk_test_${'a'.repeat(40)}`)
    expect(await real.checkKey()).toMatchObject({ ok: false, kind: 'unavailable', status: 0 })
  })

  it('stops node:http and node:https too, for anything that skips fetch', () => {
    const refusal = 'A test tried to reach api.paystack.co. Inject a fake PaystackGateway.'
    expect(() => httpsRequest('https://api.paystack.co/balance')).toThrow(refusal)
    expect(() => httpsGet({ hostname: 'api.paystack.co', path: '/balance' })).toThrow(refusal)
    expect(() => httpRequest({ host: 'api.paystack.co:80' })).toThrow(refusal)
  })

  it('runs tests on the fake, with live keys off', () => {
    expect(process.env.PAYSTACK_TRANSPORT).toBe('fake')
    expect(process.env.PAYSTACK_LIVE_KEYS).toBe('off')
  })
})

describe('what the guard lets through', () => {
  it.each([
    ['a URL object', new URL('https://api.paystack.co/balance'), 'api.paystack.co'],
    ['a Request', new Request('https://api.paystack.co/customer'), 'api.paystack.co'],
    ['a look-alike of localhost', 'http://localhost.evil.example/x', 'localhost.evil.example'],
    ['localhost as a user name', 'http://127.0.0.1@evil.example/x', 'evil.example'],
    ['any other service', 'https://api.anthropic.com/v1', 'api.anthropic.com'],
  ])('refuses %s', async (_name, input, host) => {
    await expect(fetch(input)).rejects.toThrow(`A test tried to reach ${host}.`)
  })

  it('lets a request to this machine through to the real fetch', async () => {
    const error = await fetch('http://127.0.0.1:1/').catch((e: Error) => e)
    expect(String(error)).not.toContain('A test tried to reach')
  })
})

describe('the scripted gateway', () => {
  it('answers queued results in order, records each call, and refuses an unqueued one', async () => {
    const s = scriptedGateway({
      checkKey: [paystackOk({ currencies: ['NGN'] }), paystackFailure('rejected', 401)],
    })
    const g = s.bind('sk_test_scripted')
    expect(await g.checkKey()).toEqual({ ok: true, data: { currencies: ['NGN'] } })
    expect(await g.checkKey()).toMatchObject({ ok: false, kind: 'rejected' })
    await expect(g.providers()).rejects.toThrow('No scripted Paystack result for providers')
    expect(s.calls.map((c) => c.method)).toEqual(['checkKey', 'checkKey', 'providers'])
    s.push('providers', paystackOk([]))
    expect(s.left()).toEqual({ providers: 1 })
  })
})
