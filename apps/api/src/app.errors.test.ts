import { os } from '@orpc/server'
import { PAYSTACK_UNAVAILABLE_MESSAGE } from '@vento/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { rpcHandler } from '@/app'
import type { BaseContext } from '@/context'
import { providerUnavailable } from '@/lib/errors'
import { logger } from '@/lib/logger'

// Errors the shared map defines above 500 are answers (Finance slice 11 plan §2 rule 12): a
// Paystack outage reaches the screen as a 503 with its reason, not as a 500 with a reference.

afterEach(() => {
  vi.restoreAllMocks()
})

const pub = os.$context<BaseContext>()
const router = {
  probe: {
    down: pub.handler(() => {
      throw providerUnavailable(PAYSTACK_UNAVAILABLE_MESSAGE)
    }),
    broken: pub.handler(() => {
      throw new Error('boom')
    }),
  },
}

async function call(path: string) {
  const { response } = await rpcHandler(router).handle(
    new Request(`http://localhost/rpc/probe/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ json: {} }),
    }),
    { prefix: '/rpc', context: {} as BaseContext },
  )
  if (!response) throw new Error('no response')
  const body = (await response.json()) as {
    json: { code: string; message: string; data: Record<string, unknown> }
  }
  return { status: response.status, ...body.json }
}

describe('a provider that did not answer', () => {
  it('answers 503 with provider_unavailable and logs nothing', async () => {
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const got = await call('down')
    expect(got).toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: PAYSTACK_UNAVAILABLE_MESSAGE,
      data: { reason: 'provider_unavailable' },
    })
    expect(logged).not.toHaveBeenCalled()
  })

  it('still turns an unexpected error into a logged 500 with a reference', async () => {
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const got = await call('broken')
    expect(got.status).toBe(500)
    expect(got.code).toBe('INTERNAL_SERVER_ERROR')
    expect(got.data.reference).toBeTruthy()
    expect(logged).toHaveBeenCalledTimes(1)
  })
})
