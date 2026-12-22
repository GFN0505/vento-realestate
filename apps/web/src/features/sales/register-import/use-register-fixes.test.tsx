import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { countsFixture, rowFixture } from './register.fixture'
import { registerCountsQuery } from './register-queries'
import { useRegisterFixes } from './use-register-fixes'

const imports = vi.hoisted(() => ({ fixRow: vi.fn(), fixGroup: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { registerImport: imports } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const JOB = '0193b3a4-6c1e-7d2f-9a8b-123456789abc'
/** "Too many requests", to be tried again at once. */
const busy = () => new ORPCError('TOO_MANY_REQUESTS', { data: { retryAfterSeconds: 0.001 } })
const stale = () => new ORPCError('CONFLICT', { data: { reason: 'stale' } })

function renderFixes() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const hook = renderHook(() => useRegisterFixes(JOB), { wrapper })
  return { ...hook, queryClient }
}

describe('the preview’s fixes', () => {
  it('sends fixes one at a time, in the order made', async () => {
    const order: string[] = []
    imports.fixRow.mockImplementation(async ({ fix }: { fix: { kind: string } }) => {
      order.push(`start ${fix.kind}`)
      await new Promise((r) => setTimeout(r, 5))
      order.push(`end ${fix.kind}`)
      return { row: rowFixture({ status: 'skipped' }), counts: countsFixture() }
    })
    const { result } = renderFixes()
    await act(async () => {
      await Promise.all([
        result.current.fixRow(rowFixture(), { kind: 'skip' }),
        result.current.fixRow(rowFixture(), { kind: 'unskip' }),
      ])
    })
    expect(order).toEqual(['start skip', 'end skip', 'start unskip', 'end unskip'])
  })

  it('tries again after "too many requests" and a dropped connection, then keeps the answer', async () => {
    const counts = countsFixture({ skipped: 2 })
    imports.fixGroup
      .mockRejectedValueOnce(busy())
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(counts)
    const { result, queryClient } = renderFixes()
    let ok = false
    await act(async () => {
      ok = await result.current.fixGroup({ kind: 'block', key: 'block z', fix: { areaId: null } })
    })
    expect(ok).toBe(true)
    expect(imports.fixGroup).toHaveBeenCalledTimes(3)
    expect(queryClient.getQueryData(registerCountsQuery(JOB).queryKey)).toEqual(counts)
    expect(result.current.problem).toBeNull()
  }, 10_000)

  it('counts a retried fix the server calls stale as applied: the first try got through', async () => {
    imports.fixRow.mockRejectedValueOnce(busy()).mockRejectedValueOnce(stale())
    const { result } = renderFixes()
    let ok = false
    await act(async () => {
      ok = await result.current.fixRow(rowFixture(), { kind: 'skip' })
    })
    expect(ok).toBe(true)
    expect(result.current.problem).toBeNull()
  })

  it('says so when a first try is stale: someone changed the row', async () => {
    imports.fixRow.mockRejectedValueOnce(stale())
    const { result } = renderFixes()
    let ok = true
    await act(async () => {
      ok = await result.current.fixRow(rowFixture(), { kind: 'skip' })
    })
    expect(ok).toBe(false)
    expect(result.current.problem).toBe(
      'This row changed a moment ago. The preview shows the latest; try again.',
    )
  })
})
