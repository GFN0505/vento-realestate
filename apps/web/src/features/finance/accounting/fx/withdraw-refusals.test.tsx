import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { usedRow } from './fx.fixture'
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
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => {
  api.withdraw.mockReset()
})

function open() {
  renderWithMe(
    <WithdrawSheet
      open
      row={usedRow()}
      onClose={vi.fn()}
      onAddRight={vi.fn()}
      onCorrectIt={vi.fn()}
    />,
    testMe('finance'),
  )
}
const give = async (text: string) => {
  await userEvent.type(screen.getByLabelText('Reason'), text)
  await userEvent.click(screen.getByRole('button', { name: 'Withdraw rate' }))
}

describe('Withdraw: the reason and the other refusals', () => {
  it.each([
    ['   ', 'Say why the rate is withdrawn'],
    ['no', 'Say why in at least 3 characters'],
  ])('refuses the reason %j in words, at the field, with the cursor there', async (text, words) => {
    open()
    await give(text)
    expect(await screen.findByText(words)).toBeVisible()
    expect(screen.getByLabelText('Reason')).toHaveFocus()
    expect(api.withdraw).not.toHaveBeenCalled()
  })

  it.each([
    ['rate_withdrawn', 'This rate was withdrawn on 2 Jan 2027. Add the right rate instead.'],
    ['access_changed', 'Your access changed. Reload the page to see what you can do.'],
    ['stale', 'Someone changed this rate. Check it and try again.'],
  ])('%s is said in words and keeps the reason', async (reason, words) => {
    api.withdraw.mockRejectedValue(new ORPCError('CONFLICT', { message: words, data: { reason } }))
    open()
    await give('Wrong day')
    expect(await screen.findByText(words)).toBeVisible()
    expect(screen.getByLabelText('Reason')).toHaveValue('Wrong day')
    expect(screen.getByRole('button', { name: 'Withdraw rate' })).toBeDisabled()
  })

  it('can be tried again after a server failure', async () => {
    api.withdraw.mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }))
    api.withdraw.mockResolvedValueOnce(usedRow())
    open()
    await give('Wrong day')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Withdraw rate' })).toBeEnabled())
    expect(api.withdraw).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw rate' }))
    await waitFor(() => expect(api.withdraw).toHaveBeenCalledTimes(2))
  })
})
