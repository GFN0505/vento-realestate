import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHttpTransport } from './http'

// The HTTP transport (Finance slice 11 plan §9) with the real fetch against a stub server on this
// machine: timeouts (no answer, and a body that stalls), 429 with Retry-After, 5xx, malformed
// JSON, a redirect that must not carry the key elsewhere, and a planted key that no failure or
// log line repeats.

const KEY = 'sk_test_PLANTEDsecret0000a91c'

type Handler = (req: IncomingMessage, res: ServerResponse) => void
let handler: Handler = (_req, res) => res.end()
const hits: { url: string; authorization: string | undefined }[] = []
let server: Server
let baseUrl = ''

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push({ url: req.url ?? '', authorization: req.headers.authorization })
    handler(req, res)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(() => {
  hits.length = 0
  vi.restoreAllMocks()
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
})

const gateway = (timeoutMs = 2_000) => createHttpTransport({ baseUrl, timeoutMs }).bind(KEY)

const answer =
  (status: number, body: string, headers: Record<string, string> = {}): Handler =>
  (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(body)
  }

describe('the HTTP transport against a local server', () => {
  it('sends the key as a bearer header, never in the address', async () => {
    handler = answer(200, '{"status":true,"data":[{"currency":"NGN","balance":1}]}')
    expect(await gateway().checkKey()).toEqual({ ok: true, data: { currencies: ['NGN'] } })
    expect(hits).toEqual([{ url: '/balance', authorization: `Bearer ${KEY}` }])
  })

  it('gives up when the server never answers', async () => {
    handler = () => {}
    expect(await gateway(100).checkKey()).toEqual({
      ok: false,
      kind: 'unavailable',
      status: 0,
      message: "Paystack didn't answer in time.",
    })
    expect(hits).toHaveLength(1)
  })

  it('gives up when the body stalls after the headers', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.write('{"status":true,')
    }
    expect(await gateway(150).checkKey()).toMatchObject({ ok: false, kind: 'unavailable' })
  })

  it('reads a refused connection as unavailable', async () => {
    const dead = createHttpTransport({ baseUrl: 'http://127.0.0.1:1' }).bind(KEY)
    expect(await dead.checkKey()).toMatchObject({ ok: false, kind: 'unavailable', status: 0 })
  })

  it.each([
    ['seconds', '45', 45],
    ['a fraction, rounded up', '1.2', 2],
    ['a date in the past', 'Wed, 21 Oct 2015 07:28:00 GMT', 0],
  ])('reads a 429 with Retry-After as %s', async (_name, header, seconds) => {
    handler = answer(429, '{"message":"Too many requests"}', { 'retry-after': header })
    expect(await gateway().checkKey()).toEqual({
      ok: false,
      kind: 'limited',
      status: 429,
      message: 'Too many requests',
      retryAfter: seconds,
    })
  })

  it.each([
    ['none', {}],
    ['nonsense', { 'retry-after': 'soon' }],
  ] as [string, Record<string, string>][])(
    'leaves retryAfter out of a 429 with %s, whatever the body',
    async (_name, headers) => {
      handler = answer(429, '<html>slow down</html>', headers)
      expect(await gateway().checkKey()).toEqual({
        ok: false,
        kind: 'limited',
        status: 429,
        message: 'Paystack answered 429.',
      })
    },
  )

  it.each([500, 502, 503, 504])('reads a %i with an HTML body as unavailable', async (status) => {
    handler = answer(status, '<html>Bad gateway</html>')
    expect(await gateway().providers()).toEqual({
      ok: false,
      kind: 'unavailable',
      status,
      message: `Paystack answered ${status}.`,
    })
  })

  it.each([
    ['cut-off JSON', '{"status":tru'],
    ['an empty body', ''],
    ['HTML', '<html>ok</html>'],
    ['null', 'null'],
    ['the wrong shape', '{"status":true,"data":{"id":1}}'],
  ])('never throws on a 200 with %s', async (_name, body) => {
    handler = answer(200, body)
    const calls = [
      gateway().checkKey(),
      gateway().providers(),
      gateway().fetchDedicatedAccount('1'),
      gateway().fetchCustomer('c'),
      gateway().createDedicatedAccount({ customer: 'c', preferredBank: 'test-bank' }),
      gateway().listDedicatedAccounts({ customer: 'c' }),
    ]
    for (const out of await Promise.all(calls)) {
      expect(out).toMatchObject({ ok: false, kind: 'unavailable' })
    }
  })

  it('does not follow a redirect, so the key goes nowhere else', async () => {
    handler = (req, res) => {
      if (req.url === '/elsewhere') return answer(200, '{}')(req, res)
      res.writeHead(302, { location: `${baseUrl}/elsewhere` })
      res.end()
    }
    expect(await gateway().checkKey()).toMatchObject({ ok: false, kind: 'unavailable' })
    expect(hits.map((h) => h.url)).toEqual(['/balance'])
  })

  it('keeps an id with slashes or a query inside its own path segment', async () => {
    handler = answer(404, '{"message":"not found"}')
    await gateway().fetchCustomer('../balance?x=1')
    expect(hits[0]?.url).toBe('/customer/..%2Fbalance%3Fx%3D1')
  })

  it('logs nothing and names no key in any failure', async () => {
    const out = vi.spyOn(process.stdout, 'write')
    const err = vi.spyOn(process.stderr, 'write')
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m),
    )
    const results: unknown[] = []
    for (const status of [400, 401, 404, 429, 500]) {
      handler = answer(status, '{"status":false,"message":"No"}')
      results.push(await gateway().checkKey())
    }
    handler = answer(200, '{"status":tru')
    results.push(await gateway().checkKey())
    handler = () => {}
    results.push(await gateway(50).checkKey())
    const written = [out, err, ...logs].flatMap((s) => s.mock.calls.flat().map(String)).join('')
    expect(`${written}${JSON.stringify(results)}`).not.toMatch(/PLANTED|sk_test_/)
  })

  // Plan §9, the planted key: no error body may carry it. A server (or a proxy in front of it)
  // that echoes the key in `message` must not get it stored on a row or shown on a card.
  it('never repeats the key when the answer echoes it back', async () => {
    handler = answer(401, JSON.stringify({ status: false, message: `Invalid key ${KEY}` }))
    expect(JSON.stringify(await gateway().checkKey())).not.toContain('PLANTEDsecret')
  })
})
