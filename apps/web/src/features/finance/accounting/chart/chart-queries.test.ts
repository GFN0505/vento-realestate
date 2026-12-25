import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chartListInput, chartListQuery, chartReadyNoted, forgetChartReady } from './chart-queries'

// The list's own reader, held open: it records the signal it was handed.
const read = vi.hoisted(() => ({
  signal: undefined as AbortSignal | undefined,
  answer: (_: unknown) => {},
}))

vi.mock('@/lib/orpc', () => ({
  client: {},
  orpc: {
    accounting: {
      chart: {
        key: () => ['accounting', 'chart'],
        list: {
          queryOptions: ({ input, ...rest }: { input: unknown }) => ({
            ...rest,
            queryKey: ['accounting', 'chart', 'list', input],
            queryFn: ({ signal }: { signal: AbortSignal }) => {
              read.signal = signal
              return new Promise((resolve) => {
                read.answer = resolve
              })
            },
          }),
        },
      },
    },
  },
}))

afterEach(() => forgetChartReady())

describe('the chart list read', () => {
  it('finishes when the page leaves mid-read, so "Your chart is ready" is never lost', async () => {
    const queryClient = new QueryClient()
    const options = chartListQuery(chartListInput({}))
    const observer = new QueryObserver(queryClient, options)
    const leave = observer.subscribe(() => {})
    await vi.waitFor(() => expect(read.signal).toBeDefined())

    // The page swaps observers (hover preload, then the page) and the last one leaves.
    leave()
    read.answer({ items: [], page: 1, pageSize: 100, total: 0, counts: {}, setUpNow: true })

    await vi.waitFor(() => expect(queryClient.getQueryData(options.queryKey)).toBeDefined())
    expect(read.signal?.aborted).toBe(false)
    expect(chartReadyNoted()).toBe(true)
  })
})
