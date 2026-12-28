import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { REVALUATION_CHANGED_MESSAGE } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { PostSheet } from './post-sheet'
import { preview, RATE_29_OCT, run } from './revaluation.fixture'

const api = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { fx: { revaluation: api } } } }
})
const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.post.mockReset()
  toast.success.mockReset()
})

const picks = [{ currency: 'GBP' as const, rateId: RATE_29_OCT }]
const conflict = (reason: string, message: string) =>
  new ORPCError('CONFLICT', { message, data: { reason } })

function open(p = preview()) {
  const on = { onClose: vi.fn(), onLookAgain: vi.fn() }
  renderWithMe(<PostSheet open preview={p} picks={picks} {...on} />, testMe('finance'))
  return { on }
}

/** The sheet over a page whose preview changes while it is open. */
function Moving({ on }: { on: { onClose: () => void; onLookAgain: () => void } }) {
  const [p, setP] = useState(preview())
  return (
    <>
      <button type="button" onClick={() => setP(preview({ net: '99.00', digest: '9:zzz' }))}>
        Read again
      </button>
      <PostSheet open preview={p} picks={p.digest === '2:abc' ? picks : []} {...on} />
    </>
  )
}

describe('Post the revaluation', () => {
  it('shows the entry it posts and the amount on its button', () => {
    open()
    expect(
      screen.getByRole('dialog', { name: 'Post the revaluation at 31 Oct 2026?' }),
    ).toBeVisible()
    const entry = screen.getByRole('list', { name: 'The entry' })
    expect(entry).toHaveTextContent('Debit1150-02 Bank: Access GBP ··7890₦189,000.00')
    expect(entry).toHaveTextContent('CreditSUB-0007 · Refunds payable₦135,000.00')
    expect(entry).toHaveTextContent('Credit7110 FX gains and losses: unrealised₦54,000.00')
    expect(screen.getByRole('button', { name: 'Post ₦54,000.00 revaluation' })).toBeVisible()
  })

  it('stays on the figures it opened with, and posts exactly those', async () => {
    api.post.mockResolvedValueOnce({
      run: run(),
      notice: 'Revaluation at 31 Oct 2026 posted · JE-0231',
    })
    const on = { onClose: vi.fn(), onLookAgain: vi.fn() }
    renderWithMe(<Moving on={on} />, testMe('finance'))
    // The page reads again behind the sheet (outside the modal): other figures, another digest.
    const behind = userEvent.setup({ pointerEventsCheck: 0 })
    await behind.click(screen.getByRole('button', { name: 'Read again', hidden: true }))
    await userEvent.click(screen.getByRole('button', { name: 'Post ₦54,000.00 revaluation' }))
    await waitFor(() => expect(on.onClose).toHaveBeenCalled())
    expect(api.post).toHaveBeenCalledWith({
      entityId: preview().entityId,
      on: '2026-10-31',
      rates: picks,
      digest: '2:abc',
    })
    expect(toast.success).toHaveBeenCalledWith(
      'Revaluation at 31 Oct 2026 posted · JE-0231',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Open JE-0231' }) }),
    )
  })

  it('figures that moved meanwhile are refused, and Look again goes back to the fresh ones', async () => {
    api.post.mockRejectedValueOnce(conflict('revaluation_changed', REVALUATION_CHANGED_MESSAGE))
    const { on } = open()
    await userEvent.click(screen.getByRole('button', { name: 'Post ₦54,000.00 revaluation' }))
    expect(await screen.findByText(REVALUATION_CHANGED_MESSAGE)).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Post / })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Look again' }))
    expect(on.onLookAgain).toHaveBeenCalled()
  })

  it('nothing left to move says so and only closes', async () => {
    const nothing = 'Nothing to revalue. Every foreign balance is already at the 31 Oct 2026 rate.'
    api.post.mockRejectedValueOnce(conflict('nothing_to_revalue', nothing))
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Post ₦54,000.00 revaluation' }))
    expect(await screen.findByText(nothing)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Post ₦54,000.00 revaluation' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('a dropped answer keeps Post, so the same run can be tried again', async () => {
    api.post.mockRejectedValueOnce(new Error('Failed to fetch'))
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Post ₦54,000.00 revaluation' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Post ₦54,000.00 revaluation' })).toBeEnabled()
  })
})
