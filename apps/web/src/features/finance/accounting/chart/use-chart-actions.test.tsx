import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { AccountRow, ChartList } from '@vento/shared'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { chartList, MARKETING, PARKVIEW, VICTORIA } from './chart.fixture'
import { useChartActions } from './use-chart-actions'

const api = vi.hoisted(() => ({ switch: vi.fn(), list: vi.fn() }))
vi.mock('@/lib/orpc', () => ({
  client: { accounting: { chart: api } },
  orpc: { accounting: { chart: { key: () => ['accounting', 'chart'] } } },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

// Two pages of the same account: All companies (off in Victoria) and Parkview alone (narrowed).
const ALL = ['accounting', 'chart', 'list', { show: 'active' }]
const ONE = ['accounting', 'chart', 'list', { show: 'active', entityId: PARKVIEW }]
const offOf = (q: QueryClient, key: unknown[]) => q.getQueryData<ChartList>(key)?.items[0]?.off

function setUp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  queryClient.setQueryData(ALL, chartList([{ ...MARKETING, off: [VICTORIA] }]))
  queryClient.setQueryData(ONE, chartList([{ ...MARKETING, off: [] }]))
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useChartActions(), { wrapper })
  return { queryClient, actions: () => result.current }
}

const parkview = { id: PARKVIEW, name: 'Parkview Residences SPV Ltd' }

beforeEach(() => {
  api.switch.mockReset()
})

describe('switching an account', () => {
  it('guesses each cached page from its own companies, then keeps them', async () => {
    let answer: (row: AccountRow) => void = () => {}
    api.switch.mockReturnValue(new Promise((r) => (answer = r)))
    const { queryClient, actions } = setUp()
    let done: Promise<boolean> = Promise.resolve(false)
    act(() => {
      done = actions().switchFor(MARKETING, parkview, false)
    })
    await vi.waitFor(() => expect(offOf(queryClient, ALL)).toEqual([VICTORIA, PARKVIEW]))
    expect(offOf(queryClient, ONE)).toEqual([PARKVIEW])
    await act(async () => {
      answer({ ...MARKETING, off: [PARKVIEW], version: 2 })
      await done
    })
    expect(offOf(queryClient, ALL)).toEqual([VICTORIA, PARKVIEW])
  })

  it('puts each page back as it was when the server refuses', async () => {
    api.switch.mockRejectedValue(new Error('No'))
    const { queryClient, actions } = setUp()
    await act(async () => {
      await actions().switchFor(MARKETING, parkview, false)
    })
    expect(offOf(queryClient, ALL)).toEqual([VICTORIA])
    expect(offOf(queryClient, ONE)).toEqual([])
  })
})
