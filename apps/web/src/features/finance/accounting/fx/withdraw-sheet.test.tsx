import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RATE_ID, usedRow } from './fx.fixture'
import { WithdrawSheet } from './withdraw-sheet'

const api = vi.hoisted(() => ({ withdraw: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { fx: { rates: api } } } }
})
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.withdraw.mockReset()
  toast.success.mockReset()
})

function open() {
  const on = { onClose: vi.fn(), onAddRight: vi.fn(), onCorrectIt: vi.fn() }
  renderWithMe(<WithdrawSheet open row={usedRow()} {...on} />, testMe('finance'))
  return on
}

describe('Withdraw rate', () => {
  it('asks with what it changes and needs a reason', async () => {
    open()
    const sheet = screen.getByRole('dialog', { name: 'Withdraw the CBN GBP rate for 24 Dec 2026?' })
    expect(sheet).toHaveAccessibleDescription(
      'RCT-0031 and 2 others used it. They keep ₦1,975.00. Receipts and revaluation stop offering it, and you can add the right rate after.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw rate' }))
    expect(await screen.findByText('Say why the rate is withdrawn')).toBeVisible()
    expect(api.withdraw).not.toHaveBeenCalled()
  })

  it('withdraws with the reason and offers Add the right rate', async () => {
    api.withdraw.mockResolvedValue(usedRow())
    const on = open()
    await userEvent.type(screen.getByLabelText('Reason'), 'Typed 1,975 for 1,957')
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw rate' }))
    await waitFor(() => expect(on.onClose).toHaveBeenCalled())
    expect(api.withdraw).toHaveBeenCalledWith({
      id: RATE_ID,
      version: 1,
      reason: 'Typed 1,975 for 1,957',
    })
    const [notice, options] = toast.success.mock.calls[0] ?? []
    expect(notice).toBe('CBN GBP rate for 24 Dec 2026 withdrawn')
    options.action.onClick()
    expect(on.onAddRight).toHaveBeenCalledWith(expect.objectContaining({ id: RATE_ID }))
  })

  it('says when nobody used it after all, with Correct it', async () => {
    const words = 'Nobody has used this rate yet. Correct or remove it instead.'
    api.withdraw.mockRejectedValue(
      new ORPCError('CONFLICT', { message: words, data: { reason: 'rate_not_used' } }),
    )
    const on = open()
    await userEvent.type(screen.getByLabelText('Reason'), 'Wrong day')
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw rate' }))
    expect(await screen.findByText(words)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Correct it' }))
    expect(on.onCorrectIt).toHaveBeenCalled()
  })

  it('says why it can’t when Accounting for every company is needed', async () => {
    const words =
      'Only people with Accounting for every company can change a rate. Ask your organization owner.'
    api.withdraw.mockRejectedValue(
      new ORPCError('FORBIDDEN', { message: words, data: { reason: 'all_entities_required' } }),
    )
    open()
    await userEvent.type(screen.getByLabelText('Reason'), 'Wrong day')
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw rate' }))
    expect(await screen.findByText(words)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Withdraw rate' })).toBeDisabled()
  })
})
