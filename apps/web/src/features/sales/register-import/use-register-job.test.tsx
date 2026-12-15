import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FLOW_COPY } from '@/features/import/import-copy'
import { holdNetwork } from '@/test/hold-network'
import { countsFixture, jobFixture } from './register.fixture'
import { registerImportsQuery } from './register-queries'
import { useRegisterJob } from './use-register-job'

const imports = vi.hoisted(() => ({ check: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { registerImport: imports } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const PROJECT = '0193b3a4-6c1e-7d2f-9a8b-0000000000aa'
const JOB = jobFixture().id

function renderJob(history: ReturnType<typeof jobFixture>[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(registerImportsQuery(PROJECT).queryKey, {
    items: history,
    page: 1,
    pageSize: 20,
    total: history.length,
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return renderHook(() => useRegisterJob(PROJECT, JOB, true), { wrapper })
}

describe('what the job in the address is', () => {
  it('is staged when its counts load and the history lists it waiting', async () => {
    imports.check.mockResolvedValue(countsFixture())
    const { result } = renderJob([jobFixture({ status: 'staged' })])
    expect(result.current).toEqual({ kind: 'loading' })
    await waitFor(() => expect(result.current).toEqual({ kind: 'staged' }))
  })

  it('is imported once the history says so, whatever the counts answer', async () => {
    imports.check.mockRejectedValue(
      new ORPCError('CONFLICT', { data: { reason: 'job_not_staged' } }),
    )
    const { result } = renderJob([jobFixture({ status: 'imported' })])
    expect(result.current).toEqual({ kind: 'imported' })
  })

  it('says it was cancelled when it is no longer staged and never imported', async () => {
    imports.check.mockRejectedValue(
      new ORPCError('CONFLICT', { data: { reason: 'job_not_staged' } }),
    )
    const { result } = renderJob([jobFixture({ status: 'discarded' })])
    await waitFor(() =>
      expect(result.current).toEqual({ kind: 'gone', message: FLOW_COPY.cancelled }),
    )
  })

  it('says it is not on this project when the server doesn’t know it', async () => {
    imports.check.mockRejectedValue(new ORPCError('NOT_FOUND'))
    const { result } = renderJob([])
    await waitFor(() =>
      expect(result.current).toEqual({ kind: 'gone', message: FLOW_COPY.elsewhere }),
    )
  })

  it('keeps loading through "too many requests" and tries again', async () => {
    imports.check
      .mockRejectedValueOnce(
        new ORPCError('TOO_MANY_REQUESTS', { data: { retryAfterSeconds: 0.01 } }),
      )
      .mockResolvedValue(countsFixture())
    const { result } = renderJob([jobFixture({ status: 'staged' })])
    await waitFor(() => expect(imports.check).toHaveBeenCalledTimes(1))
    expect(result.current).toEqual({ kind: 'loading' })
    await waitFor(() => expect(result.current).toEqual({ kind: 'staged' }))
    expect(imports.check).toHaveBeenCalledTimes(2)
  })
})
