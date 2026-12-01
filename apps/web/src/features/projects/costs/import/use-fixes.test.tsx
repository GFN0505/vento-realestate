import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { BoqImportRow } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { client, orpc } from '@/lib/orpc'
import { useImportFixes } from './use-fixes'

vi.mock('@/lib/orpc', async (original) => {
  const actual = await original<typeof import('@/lib/orpc')>()
  return {
    ...actual,
    client: { projects: { boqImport: { fixRow: vi.fn(), fixSection: vi.fn(), rows: vi.fn() } } },
  }
})

const counts = { ready: 1, needsFix: 0, headings: 0, subtotals: 0, skipped: 0 }
const row = (version: number, status: BoqImportRow['status'] = 'needs_fix'): BoqImportRow => ({
  rowNumber: 2,
  kind: 'item',
  status,
  values: {
    description: 'Cement',
    specification: null,
    unit: 'bag',
    quantity: '2',
    rate: null,
    amount: null,
    fileAmount: null,
    section: null,
    itemRef: null,
    materialName: null,
    areaName: null,
  },
  phase: null,
  material: null,
  area: null,
  problems: [],
  version,
})

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const key = orpc.projects.boqImport.rows.queryKey({
    input: { jobId: 'job-1', status: 'all', page: 1, pageSize: 50 },
  })
  queryClient.setQueryData(key, { items: [row(1)], page: 1, pageSize: 50, total: 1 })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const result = renderHook(() => useImportFixes('job-1'), { wrapper }).result
  return { result }
}

describe('the preview fixes', () => {
  it('send one at a time, in order, each with the version the one before left', async () => {
    const calls: number[] = []
    vi.mocked(client.projects.boqImport.fixRow).mockImplementation(async (input) => {
      calls.push(input.expectedVersion)
      return { row: row(input.expectedVersion + 1), counts } as never
    })
    const { result } = setup()
    await act(async () => {
      const first = result.current.fixRow(row(1), { rate: '100' })
      const second = result.current.fixRow(row(1), { quantity: '3' })
      await Promise.all([first, second])
    })
    expect(calls).toEqual([1, 2])
    expect(result.current.problem).toBeNull()
  })

  it('say someone else changed the row when the first try is stale', async () => {
    vi.mocked(client.projects.boqImport.fixRow)
      .mockReset()
      .mockRejectedValueOnce(new ORPCError('CONFLICT', { data: { reason: 'stale' } }))
    const { result } = setup()
    await act(() => result.current.fixRow(row(1), { rate: '100' }))
    expect(result.current.problem).toMatch(/Someone changed this row/)
  })

  it('stay quiet when a retry after a dropped line is stale: the first try got through', async () => {
    vi.mocked(client.projects.boqImport.fixRow)
      .mockReset()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ORPCError('CONFLICT', { data: { reason: 'stale' } }))
    const { result } = setup()
    await act(() => result.current.fixRow(row(1), { rate: '100' }))
    expect(client.projects.boqImport.fixRow).toHaveBeenCalledTimes(2)
    expect(result.current.problem).toBeNull()
  })
})
