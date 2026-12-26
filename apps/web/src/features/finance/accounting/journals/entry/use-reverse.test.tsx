import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { entry } from '../journals.fixture'
import { useReverse } from './use-reverse'

const api = vi.hoisted(() => ({ reverse: vi.fn(), get: vi.fn(), approval: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: {
      accounting: { journals: { reverse: api.reverse, get: api.get } },
      approvals: { get: api.approval },
    },
  }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  toast.success.mockReset()
})

const REQUEST = '01900000-0000-7000-8000-0000000000aa'
const e = entry({ reversal: { waitingRequestId: null, canReverse: true } })
const dropped = () =>
  new ORPCError('SERVICE_UNAVAILABLE', { status: 503, data: { retryAfterSeconds: 0.001 } })
const waiting = () =>
  new ORPCError('CONFLICT', {
    message: 'A reversal of this journal is waiting for approval. Cancel that request first.',
    data: { reason: 'reversal_waiting' },
  })

function ask() {
  const onSent = vi.fn()
  const onRefused = vi.fn()
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useReverse(e, { onSent, onRefused }), { wrapper })
  act(() => result.current.mutate({ entryId: e.id, on: '2027-01-09', reason: 'Posted twice' }))
  return { onSent, onRefused }
}

describe('useReverse after a lost answer', () => {
  beforeEach(() => {
    api.reverse.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(waiting())
    api.get.mockResolvedValue({ ...e, reversal: { waitingRequestId: REQUEST, canReverse: false } })
  })

  it('counts the waiting reversal as sent when the request is this person’s own', async () => {
    api.approval.mockResolvedValue({ id: REQUEST, isOwn: true })
    const { onSent, onRefused } = ask()
    await waitFor(() => expect(onSent).toHaveBeenCalledOnce())
    expect(toast.success).toHaveBeenCalledWith('Reversal sent for approval')
    expect(onRefused).not.toHaveBeenCalled()
  })

  it('says someone else asked first when the request isn’t theirs', async () => {
    api.approval.mockResolvedValue({ id: REQUEST, isOwn: false })
    const { onSent, onRefused } = ask()
    await waitFor(() =>
      expect(onRefused).toHaveBeenCalledWith(
        'settled',
        'A reversal of this journal is waiting for approval. Cancel that request first.',
      ),
    )
    expect(onSent).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
