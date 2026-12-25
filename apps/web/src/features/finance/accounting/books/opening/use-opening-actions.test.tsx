import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { openingsQuery } from '../books-queries'
import { round, VICTORIA } from './opening.fixture'
import { useOpeningActions } from './use-opening-actions'

const api = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { accounting: { openings: api } } }
})

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

beforeEach(() => {
  api.send.mockReset()
  queryClient.clear()
  queryClient.setQueryData(openingsQuery(VICTORIA).queryKey, round({ version: 3 }))
})

describe('Send on the opening balances', () => {
  it('sends at the version the page shows and keeps the round it answers with', async () => {
    const sent = round({ version: 4, status: 'sent' })
    api.send.mockResolvedValue({ round: sent, notice: 'Sent for approval' })
    const { result } = renderHook(() => useOpeningActions(VICTORIA), { wrapper })
    await result.current.send('Audited accounts')
    expect(api.send).toHaveBeenCalledWith({
      entityId: VICTORIA,
      version: 3,
      note: 'Audited accounts',
    })
    expect(queryClient.getQueryData(openingsQuery(VICTORIA).queryKey)).toEqual(sent)
  })

  it('refreshes Accounting (books and cards), the approvals inbox and its count', async () => {
    api.send.mockResolvedValue({ round: round({ status: 'sent' }), notice: 'Sent' })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { result } = renderHook(() => useOpeningActions(VICTORIA), { wrapper })
    await result.current.send('Audited accounts')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.accounting.key() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.approvals.key() })
  })

  // The checklist's Start your books row moves on once the opening balances are sent.
  it('refreshes the setup checklist, whose Start your books row moves on', async () => {
    api.send.mockResolvedValue({ round: round({ status: 'sent' }), notice: 'Sent' })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { result } = renderHook(() => useOpeningActions(VICTORIA), { wrapper })
    await result.current.send('Audited accounts')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.checklist.key() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.accounting.key() })
  })

  it('refuses while the opening balances have not loaded, without calling the server', async () => {
    queryClient.clear()
    const { result } = renderHook(() => useOpeningActions(VICTORIA), { wrapper })
    await expect(result.current.send('x')).rejects.toThrow(/still loading/)
    expect(api.send).not.toHaveBeenCalled()
  })
})
