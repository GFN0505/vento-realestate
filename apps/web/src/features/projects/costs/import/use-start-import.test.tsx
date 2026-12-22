import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { client } from '@/lib/orpc'
import { draftFor, stagedRows } from './import-draft'
import { StartProblem, useStartImport } from './use-start-import'

vi.mock('@/lib/orpc', async (original) => {
  const actual = await original<typeof import('@/lib/orpc')>()
  return {
    ...actual,
    client: { projects: { boqImport: { start: vi.fn(), addRows: vi.fn(), check: vi.fn() } } },
  }
})

const api = client.projects.boqImport
const counts = { ready: 3, needsFix: 0, headings: 0, subtotals: 0, skipped: 0 }

function draft(fileName = 'qs.csv', rows = 3) {
  return draftFor({
    fileName,
    fileBytes: 10,
    fileSha256: 'a'.repeat(64),
    sheets: [
      {
        name: '',
        rows: [
          ['Description', 'Unit', 'Qty', 'Rate'],
          ...Array.from({ length: rows }, (_, i) => [`Item ${i + 1}`, 'bag', '2', '100']),
        ],
      },
    ],
  })
}

function setup() {
  const queryClient = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return renderHook(() => useStartImport('p-1'), { wrapper }).result
}

afterEach(() => vi.mocked(api.start).mockReset())

describe('starting an import', () => {
  it('sends the rows and checks them, returning the job', async () => {
    vi.mocked(api.start).mockResolvedValue({ jobId: 'job-1' } as never)
    vi.mocked(api.addRows).mockResolvedValue({} as never)
    vi.mocked(api.check).mockResolvedValue(counts as never)
    const result = setup()
    expect(stagedRows(draft())).toHaveLength(3)
    let job: string | null = null
    await act(async () => {
      job = await result.current.start(draft(), new AbortController().signal)
    })
    expect(job).toBe('job-1')
    expect(result.current.started.current).toBe('job-1')
  })

  it('stops between batches when the person leaves, keeping the started job to discard', async () => {
    const controller = new AbortController()
    vi.mocked(api.start).mockResolvedValue({ jobId: 'job-2' } as never)
    vi.mocked(api.addRows).mockImplementation(async () => {
      controller.abort()
      return {} as never
    })
    vi.mocked(api.check).mockClear()
    const result = setup()
    let job: string | null = 'x'
    await act(async () => {
      job = await result.current.start(draft('qs.csv', 1200), controller.signal)
    })
    expect(job).toBeNull()
    expect(api.addRows).toHaveBeenCalledTimes(1)
    expect(api.check).not.toHaveBeenCalled()
    expect(result.current.started.current).toBe('job-2')
    expect(result.current.error).toBeNull()
  })

  it('keeps the error when a batch fails part-way, with the job to discard', async () => {
    vi.mocked(api.start).mockResolvedValue({ jobId: 'job-3' } as never)
    vi.mocked(api.addRows)
      .mockReset()
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('refused'))
    const result = setup()
    await act(async () => {
      await result.current.start(draft('qs.csv', 700), new AbortController().signal)
    })
    expect((result.current.error as Error).message).toBe('refused')
    expect(result.current.started.current).toBe('job-3')
    expect(result.current.sending).toBeNull()
  })

  it('refuses a file name with hidden characters before sending anything', async () => {
    const result = setup()
    await act(async () => {
      await result.current.start(draft('bill‮gnp.csv'), new AbortController().signal)
    })
    expect(result.current.error).toBeInstanceOf(StartProblem)
    expect(api.start).not.toHaveBeenCalled()
  })
})
