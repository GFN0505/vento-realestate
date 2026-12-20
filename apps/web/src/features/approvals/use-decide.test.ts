import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { refreshRecords } from './use-decide'

describe('refreshing records after a decision', () => {
  it('refreshes the sale, its unit and the refund once an ending is decided or cancelled', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    refreshRecords(queryClient, 'sales.subscription.end')

    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.sales.key() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.finance.key() })
  })

  it('leaves sales and finance alone for an unrelated action', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    refreshRecords(queryClient, 'access.role.update')

    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: orpc.sales.key() })
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: orpc.finance.key() })
  })
})
