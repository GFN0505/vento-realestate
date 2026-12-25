import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { EndQuote } from '@vento/shared'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EndDraft } from './end-values'
import { useEnd } from './use-end'

const api = vi.hoisted(() => ({ end: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { sales: { subscriptions: api } } }
})
vi.mock('./end-values', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./end-values')>()),
  endInput: () => ({}),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
)

const quote = {} as EndQuote
const draft = {} as EndDraft
const SUB = '01900000-0000-7000-8000-0000000000a1'

const refusal = (reason: string, message: string) =>
  new ORPCError('CONFLICT', { message, data: { reason }, defined: true })

beforeEach(() => {
  api.end.mockReset()
  toast.success.mockReset()
})

async function endWith(error: unknown) {
  api.end.mockRejectedValue(error)
  const onDone = vi.fn()
  const { result } = renderHook(() => useEnd(SUB, 'cancelled', onDone), { wrapper })
  let problems: unknown
  await act(async () => {
    problems = await result.current.end(quote, draft)
  })
  return { problems, error: result.current.error, onDone }
}

describe('ending a sale refused over the books', () => {
  it.each(['books_before_start', 'books_locked'])(
    'says %s under the date and keeps the footer clear',
    async (reason) => {
      const words = 'Books for Lekki Pearl Estates Ltd start on 30 Nov 2026.'
      const out = await endWith(refusal(reason, words))
      expect(out.problems).toEqual({ effectiveOn: words })
      expect(out.error).toBeNull()
      expect(out.onDone).not.toHaveBeenCalled()
    },
  )

  it('still says effective_on under the date, and kept_over_received under the amount', async () => {
    expect((await endWith(refusal('effective_on', 'Pick a date'))).problems).toEqual({
      effectiveOn: 'Pick a date',
    })
    expect((await endWith(refusal('kept_over_received', 'Too much'))).problems).toEqual({
      keptAmount: 'Too much',
    })
  })

  it('puts a refusal that belongs to no field in the footer', async () => {
    const out = await endWith(refusal('something_else', 'Not now'))
    expect(out.problems).toBeNull()
    expect(out.error).toBeInstanceOf(ORPCError)
  })
})
