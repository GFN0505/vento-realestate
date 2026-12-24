import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addDays, dueDateText, lagosTodayIso } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { LogCallSheet } from './log-call-sheet'

const api = vi.hoisted(() => ({ log: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, sales: { calls: api } } }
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
beforeEach(() => api.log.mockReset())

const sale = {
  subscriptionId: '01900000-0000-7000-8000-000000000098',
  buyerName: 'Tunde Bakare',
  unitNumber: 'C-09',
  owed: '₦12,600,000.00 · 75 days',
  promiseOn: null as string | null,
}
const today = lagosTodayIso()

function open(remindersOn = false, promiseOn: string | null = null) {
  const onClose = vi.fn()
  renderWithMe(
    <LogCallSheet open sale={{ ...sale, promiseOn }} remindersOn={remindersOn} onClose={onClose} />,
    testMe('sales'),
  )
  return onClose
}

describe('Log call', () => {
  it('names the buyer and unit, and asks for the date only for a promise', async () => {
    open()
    expect(screen.getByRole('dialog', { name: 'Log call' })).toHaveAccessibleDescription(
      'Tunde Bakare · C-09₦12,600,000.00 · 75 days',
    )
    expect(screen.queryByLabelText('Promised to pay on')).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: 'Promised to pay' }))
    const date = screen.getByLabelText('Promised to pay on')
    expect(date).toHaveValue(addDays(today, 7))
    expect(date).toHaveAttribute('min', today)
    expect(date).toHaveAttribute('max', addDays(today, 30))
  })

  it('says a promise pauses automatic reminders, when Finance has them on', async () => {
    open(true)
    await userEvent.click(screen.getByRole('radio', { name: 'Promised to pay' }))
    expect(
      screen.getByText(`Automatic reminders pause until ${dueDateText(addDays(today, 7))}.`, {
        exact: false,
      }),
    ).toBeVisible()
  })

  it('says a new call replaces the open promise', () => {
    open(false, '2026-12-15')
    expect(screen.getByText('This replaces Tunde’s promise to pay on 15 Dec.')).toBeVisible()
  })

  it('asks what happened before it saves, and moves focus there', async () => {
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Log call' }))
    expect(screen.getByText('Pick what happened')).toBeVisible()
    expect(screen.getByRole('radio', { name: 'Reached' })).toHaveFocus()
    expect(api.log).not.toHaveBeenCalled()
  })

  it('logs the promise with its date and note, and closes with "Call logged"', async () => {
    api.log.mockResolvedValue({})
    const onClose = open()
    await userEvent.click(screen.getByRole('radio', { name: 'Promised to pay' }))
    await userEvent.type(screen.getByLabelText('Note (optional)'), 'Transfer on Friday')
    await userEvent.click(screen.getByRole('button', { name: 'Log call' }))
    expect(api.log).toHaveBeenCalledWith({
      subscriptionId: sale.subscriptionId,
      outcome: 'promised_to_pay',
      promiseOn: addDays(today, 7),
      note: 'Transfer on Friday',
    })
    expect(toast.success).toHaveBeenCalledWith('Call logged', expect.anything())
    expect(onClose).toHaveBeenCalled()
  })

  it('keeps what was typed when the sale has ended', async () => {
    api.log.mockRejectedValueOnce(
      new ORPCError('CONFLICT', {
        message: 'This sale has ended, so calls can’t be logged on it.',
        data: { reason: 'sale_ended' },
      }),
    )
    open()
    await userEvent.click(screen.getByRole('radio', { name: 'No answer' }))
    await userEvent.type(screen.getByLabelText('Note (optional)'), 'Rang twice')
    await userEvent.click(screen.getByRole('button', { name: 'Log call' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This sale has ended')
    expect(screen.getByLabelText('Note (optional)')).toHaveValue('Rang twice')
  })
})
