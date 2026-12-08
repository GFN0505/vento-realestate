import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BuyerField, blankBuyer } from './buyer-values'
import { matchFixture } from './buyers.fixture'
import { type MatchProbe, probeOf, useDuplicateCheck } from './use-duplicate-check'

const api = vi.hoisted(() => ({ match: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { contacts: api } },
}))

const left = (...fields: BuyerField[]) => new Set<BuyerField>(fields)
const typed = { ...blankBuyer(), phoneCountry: 'NG', phoneNational: '0803 000 4101' }

describe('probeOf', () => {
  it('asks only about a field that was left holding a complete value', () => {
    expect(probeOf(typed, left(), null, undefined)).toBeNull()
    expect(
      probeOf({ ...typed, phoneNational: '0803 000' }, left('phone'), null, undefined),
    ).toBeNull()
    expect(probeOf(typed, left('phone'), null, undefined)).toEqual({ phone: '+2348030004101' })
    expect(probeOf({ ...typed, email: 'ada@' }, left('email'), null, undefined)).toBeNull()
  })

  it("on an edit, skips keys that haven't changed and leaves the buyer out", () => {
    const withEmail = { ...typed, email: 'ada@example.com' }
    expect(probeOf(withEmail, left('phone', 'email'), withEmail, 'c1')).toBeNull()
    expect(
      probeOf({ ...withEmail, email: 'ada@new.example.com' }, left('email'), withEmail, 'c1'),
    ).toEqual({ email: 'ada@new.example.com', excludeId: 'c1' })
  })
})

describe('useDuplicateCheck', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    api.match.mockResolvedValue({ matches: [matchFixture()] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  function wrapper({ children }: { children: ReactNode }) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }

  it('waits for the value to settle, then asks once', async () => {
    const { result, rerender } = renderHook(
      ({ probe }: { probe: MatchProbe | null }) => useDuplicateCheck(probe),
      { wrapper, initialProps: { probe: null as MatchProbe | null } },
    )
    rerender({ probe: { email: 'a@example.com' } })
    rerender({ probe: { email: 'ada@example.com' } })
    expect(result.current.checking).toBe(true)
    expect(api.match).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(450))
    await vi.waitFor(() => expect(result.current.matches).toHaveLength(1))
    expect(api.match).toHaveBeenCalledTimes(1)
    expect(api.match).toHaveBeenCalledWith({ email: 'ada@example.com' }, expect.anything())
  })

  it('never asks with nothing complete', async () => {
    renderHook(() => useDuplicateCheck(null), { wrapper })
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(api.match).not.toHaveBeenCalled()
  })
})
