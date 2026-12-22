import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pid, poFixture } from './procurement.fixture'
import { type PoSaveInput, usePoSave } from './use-po-save'

const t = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), send: vi.fn(), preview: vi.fn() }))

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { po: { create: t.create, update: t.update, send: t.send } } },
}))
vi.mock('./procurement-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./procurement-queries')>()),
  invalidateProcurement: () => {},
  poPreviewQuery: (subject: { id: string }, total: string) => ({
    queryKey: ['t-preview', subject.id, total],
    queryFn: () => t.preview(),
  }),
}))

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

/** What the form would build: a create without a draft, else an update of it. */
const build = (base: { id: string; version: number } | null): PoSaveInput =>
  base
    ? { update: { id: base.id, expectedVersion: base.version } }
    : { create: { projectId: pid(1), vendorId: pid(3), deliverBy: '2026-12-05', lines: [] } }

beforeEach(() => {
  vi.clearAllMocks()
  t.preview.mockResolvedValue({ needed: false })
})

describe('saving a purchase order', () => {
  it('after a send fails, the retry updates the draft it made instead of drafting a second', async () => {
    const draft = poFixture({ version: 1 })
    t.create.mockResolvedValue(draft)
    t.update.mockResolvedValue({ ...draft, version: 2 })
    t.send
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({ po: draft, outcome: 'approved', notice: 'PO-0007 issued' })
    const onSaved = vi.fn()
    const { result } = renderHook(() => usePoSave(onSaved, null), { wrapper })

    await act(async () => result.current.save('send', build))
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error))
    expect(onSaved).not.toHaveBeenCalled()

    await act(async () => result.current.save('send', build))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(t.create).toHaveBeenCalledTimes(1)
    expect(t.update).toHaveBeenCalledWith({ id: draft.id, expectedVersion: 1 })
    expect(t.send).toHaveBeenLastCalledWith({ id: draft.id, expectedVersion: 2 })
  })

  it('updates with the version the form opened at, not a later one', async () => {
    t.update.mockResolvedValue(poFixture({ version: 4 }))
    const { result } = renderHook(() => usePoSave(vi.fn(), { id: pid(700), version: 3 }), {
      wrapper,
    })
    await act(async () => result.current.save('draft', build))
    await waitFor(() => expect(t.update).toHaveBeenCalledWith({ id: pid(700), expectedVersion: 3 }))
    // The next save follows the version the server answered with.
    await act(async () => result.current.save('draft', build))
    await waitFor(() =>
      expect(t.update).toHaveBeenLastCalledWith({ id: pid(700), expectedVersion: 4 }),
    )
  })
})
