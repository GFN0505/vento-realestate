import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { subscriptionFixture } from './subscription.fixture'
import { useAllocateAddress } from './use-allocate-address'

const closeAllocate = vi.fn()
vi.mock('../use-subscriptions-address', () => ({
  useSubscriptionsAddress: () => ({ closeAllocate }),
}))

const ready = subscriptionFixture()
const notReady = subscriptionFixture({
  allocation: { state: 'not_ready', reason: 'overdue', reasonText: 'Overdue' },
  can: { allocate: false },
})

describe('useAllocateAddress (?allocate=1)', () => {
  it('opens the confirm while the sale is ready', () => {
    closeAllocate.mockClear()
    const { result } = renderHook(() => useAllocateAddress(ready, 1))
    expect(result.current).toBe(true)
    expect(closeAllocate).not.toHaveBeenCalled()
  })

  it("drops Home's out-of-date link when the sale isn't ready", () => {
    closeAllocate.mockClear()
    const { result } = renderHook(() => useAllocateAddress(notReady, 1))
    expect(result.current).toBe(false)
    expect(closeAllocate).toHaveBeenCalledTimes(1)
  })

  it('stays open when a refusal re-reads the sale as not ready, so its words stay on screen', () => {
    closeAllocate.mockClear()
    const { result, rerender } = renderHook(({ s }) => useAllocateAddress(s, 1), {
      initialProps: { s: ready },
    })
    rerender({ s: notReady })
    expect(result.current).toBe(true)
    expect(closeAllocate).not.toHaveBeenCalled()
  })

  it('closes with the parameter', () => {
    const { result, rerender } = renderHook(({ a }) => useAllocateAddress(ready, a), {
      initialProps: { a: 1 as 1 | undefined },
    })
    rerender({ a: undefined })
    expect(result.current).toBe(false)
  })
})
