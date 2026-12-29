import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CBN_SOURCE_HELP, lagosTodayIso } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RATE_ID, rateRow } from './fx.fixture'
import { RateSheet } from './rate-sheet'

const api = vi.hoisted(() => ({ add: vi.fn(), correct: vi.fn() }))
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
  api.add.mockReset()
  api.correct.mockReset()
  toast.success.mockReset()
})

const today = lagosTodayIso()
const conflict = (reason: string, message: string, extra: object = {}) =>
  new ORPCError('CONFLICT', { message, data: { reason, ...extra } })

function open(row: ReturnType<typeof rateRow> | null = null) {
  const on = { onClose: vi.fn(), onCorrectIt: vi.fn(), onWithdraw: vi.fn() }
  renderWithMe(<RateSheet open row={row} canChange {...on} />, testMe('finance'))
  return on
}

const rateBox = () => screen.getByLabelText(/^Rate \(₦ per 1/)

describe('Add rate', () => {
  it('opens on today, the CBN source and says which CBN figure to copy', () => {
    open()
    expect(screen.getByRole('dialog', { name: 'Add rate' })).toBeVisible()
    expect(screen.getByLabelText('Date')).toHaveValue(today)
    expect(screen.getByLabelText('Date')).toHaveAttribute('max', today)
    expect(screen.getByRole('radio', { name: 'CBN' })).toBeChecked()
    expect(screen.getByText(CBN_SOURCE_HELP)).toBeVisible()
  })

  it('asks for the rate in words and puts the cursor there', async () => {
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Add rate' }))
    expect(await screen.findByText('Enter the rate in naira for 1 unit')).toBeVisible()
    await waitFor(() => expect(rateBox()).toHaveFocus())
    expect(api.add).not.toHaveBeenCalled()
  })

  it('warns about a jump in amber, and Add anyway sends it confirmed', async () => {
    const jump =
      '₦19,750.00 is 900% above the last GBP rate, ₦1,975.00 on 24 Dec 2026. Add it anyway?'
    api.add.mockRejectedValueOnce(conflict('rate_jump', jump, { percent: '900' }))
    api.add.mockResolvedValueOnce(rateRow({ date: today, rate: '19750.000000' }))
    const on = open()
    await userEvent.click(screen.getByRole('radio', { name: /GBP/ }))
    await userEvent.type(rateBox(), '19,750')
    await userEvent.click(screen.getByRole('button', { name: 'Add rate' }))
    expect(await screen.findByText(jump)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Add anyway' }))
    await waitFor(() => expect(on.onClose).toHaveBeenCalled())
    expect(api.add).toHaveBeenLastCalledWith(
      expect.objectContaining({ currency: 'GBP', rate: '19750.000000', confirmJump: true }),
    )
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^GBP rate for .+ added$/))
  })

  it('names the rate already there for the day and offers Correct it', async () => {
    const exists = "There's already a CBN GBP rate for 24 Dec 2026: ₦1,975.00. Correct it instead."
    api.add.mockRejectedValueOnce(conflict('rate_exists', exists, { rateId: RATE_ID }))
    const on = open()
    await userEvent.type(rateBox(), '1980')
    await userEvent.click(screen.getByRole('button', { name: 'Add rate' }))
    expect(await screen.findByText(exists)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Correct it' }))
    expect(on.onCorrectIt).toHaveBeenCalledWith(RATE_ID, expect.objectContaining({ date: today }))
  })

  it('says a future date at the date', async () => {
    api.add.mockRejectedValueOnce(
      new ORPCError('BAD_REQUEST', {
        message: "Rates can't be dated after today.",
        data: { reason: 'date_in_future' },
      }),
    )
    open()
    await userEvent.type(rateBox(), '1980')
    await userEvent.click(screen.getByRole('button', { name: 'Add rate' }))
    expect(await screen.findByText("Rates can't be dated after today.")).toBeVisible()
    expect(screen.getByLabelText('Date')).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('Correct rate', () => {
  it('keeps the currency, day and source, and offers Withdraw it once someone used the rate', async () => {
    const used =
      "RCT-0031 used this rate, so it can't be changed. Withdraw it and add the right one."
    api.correct.mockRejectedValueOnce(conflict('rate_used', used))
    const on = open(rateRow())
    expect(
      screen.getByRole('dialog', { name: 'Correct the CBN GBP rate for 24 Dec 2026' }),
    ).toBeVisible()
    expect(screen.queryByLabelText('Date')).toBeNull()
    expect(rateBox()).toHaveValue('1975')
    await userEvent.clear(rateBox())
    await userEvent.type(rateBox(), '1957')
    await userEvent.click(screen.getByRole('button', { name: 'Save rate' }))
    expect(await screen.findByText(used)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Save rate' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw it' }))
    expect(on.onWithdraw).toHaveBeenCalledWith(expect.objectContaining({ id: RATE_ID }))
    expect(api.correct).toHaveBeenCalledWith(
      expect.objectContaining({ id: RATE_ID, version: 1, rate: '1957.000000', confirmJump: false }),
    )
  })
})
