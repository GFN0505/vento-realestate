import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ConfirmExactButton, ConfirmExactNotes } from './confirm-exact'
import { lineRow } from './statements.fixture'
import { useConfirmExact } from './use-confirm-exact'

const api = vi.hoisted(() => ({ lines: vi.fn(), confirm: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, statements: api } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
// Retries wait no time here.
vi.mock('@/features/import/send-rows', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/import/send-rows')>()
  return {
    ...real,
    sendRows: (o: Parameters<typeof real.sendRows>[0]) =>
      real.sendRows({ ...o, wait: async () => {} }),
  }
})

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const STATEMENT = '01900000-0000-7000-8000-000000000100'
const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`
const lines = Array.from({ length: 31 }, (_, i) => lineRow({ id: id(i + 1), digest: `d${i + 1}` }))
const dollars = lineRow({ id: id(99), currency: 'USD' })

function Harness() {
  const bulk = useConfirmExact(STATEMENT)
  return (
    <>
      <ConfirmExactButton bulk={bulk} exact={{ count: 31, total: '76854177.00' }} />
      <ConfirmExactNotes bulk={bulk} />
    </>
  )
}

const done = (batch: { lineIds: string[] }) => ({
  done: batch.lineIds.map((lineId) => ({ lineId, match: 'receipt_recorded' })),
  skipped: [],
})

describe('Confirm all exact matches', () => {
  it('sends the naira lines 25 at a time with the digest each was read with', async () => {
    api.lines.mockResolvedValue({ items: [...lines, dollars], page: 1, pageSize: 100, total: 32 })
    api.confirm.mockImplementation(async (b) => done(b))
    renderWithMe(<Harness />, testMe('finance'))
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm 31 exact matches · ₦76,854,177.00' }),
    )
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(api.confirm).toHaveBeenCalledTimes(2)
    const [first, second] = api.confirm.mock.calls.map(([b]) => b)
    expect(first.lineIds).toHaveLength(25)
    expect(first.expected[id(1)]).toBe('d1')
    expect(second.lineIds).toHaveLength(6)
    expect(second.lineIds).not.toContain(id(99))
    expect(toast.success).toHaveBeenCalledWith('31 matched · 31 receipts issued and emailed')
  })

  it('tries a batch again on a weak connection, then stops with Try again', async () => {
    api.lines.mockResolvedValue({ items: lines.slice(0, 3), page: 1, pageSize: 100, total: 3 })
    api.confirm.mockRejectedValue(new TypeError('Failed to fetch'))
    renderWithMe(<Harness />, testMe('finance'))
    await userEvent.click(screen.getByRole('button', { name: /Confirm 31 exact matches/ }))
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(api.confirm.mock.calls.length).toBeGreaterThan(1)
  })

  it('names the lines that changed meanwhile and leaves them on the page', async () => {
    api.lines.mockResolvedValue({ items: lines.slice(0, 2), page: 1, pageSize: 100, total: 2 })
    api.confirm.mockResolvedValue({
      done: [{ lineId: id(1), match: 'receipt_recorded' }],
      skipped: [{ lineId: id(2), words: 'Changed since you looked; check it again.' }],
    })
    renderWithMe(<Harness />, testMe('finance'))
    await userEvent.click(screen.getByRole('button', { name: /Confirm 31 exact matches/ }))
    expect(await screen.findByText(/Changed since you looked/)).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith(
      '1 matched · 1 receipt issued and emailed · 1 skipped',
    )
  })

  it('stops at once on a refusal that trying again won’t fix', async () => {
    api.lines.mockResolvedValue({ items: lines.slice(0, 2), page: 1, pageSize: 100, total: 2 })
    api.confirm.mockRejectedValue(
      new ORPCError('FORBIDDEN', {
        message: 'You can no longer do this.',
        data: { reason: 'forbidden' },
      }),
    )
    renderWithMe(<Harness />, testMe('finance'))
    await userEvent.click(screen.getByRole('button', { name: /Confirm 31 exact matches/ }))
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(api.confirm).toHaveBeenCalledTimes(1)
  })
})
