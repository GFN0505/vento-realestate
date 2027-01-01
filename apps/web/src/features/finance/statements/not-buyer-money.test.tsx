import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { NotBuyerMoney } from './not-buyer-money'
import { lineRow } from './statements.fixture'

const api = vi.hoisted(() => ({ bankItem: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, statements: api } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('./clearing-journal', () => ({ preloadClearingJournal: () => {} }))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const ACCOUNT = 'Wema Bank ··6789'
const charge = lineRow({ direction: 'debit', amount: '2350.00', narration: 'SMS ALERT CHARGES' })

function show(props: Partial<Parameters<typeof NotBuyerMoney>[0]> = {}) {
  const onJournal = vi.fn()
  const onDone = vi.fn()
  renderWithMe(
    <NotBuyerMoney
      line={charge}
      account={ACCOUNT}
      canItem
      onJournal={onJournal}
      onDone={onDone}
      {...props}
    />,
    testMe('finance'),
  )
  return { onJournal, onDone }
}

describe('Not buyer money', () => {
  it('offers the templates for money out, each with its posting in words', () => {
    show()
    expect(screen.getByRole('radio', { name: /Bank charges/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /WHT/ })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /Interest/ })).not.toBeInTheDocument()
    expect(
      screen.getByText('Records ₦2,350.00 bank charges from Wema Bank ··6789 on 28 Dec 2026'),
    ).toBeInTheDocument()
  })

  it('records the picked item and says which journal posted it', async () => {
    api.bankItem.mockResolvedValue({ line: charge, entry: { id: 'e', number: 'JE-0262' } })
    const { onDone } = show()
    await userEvent.click(screen.getByRole('radio', { name: /WHT/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Record ₦2,350.00 WHT' }))
    expect(api.bankItem).toHaveBeenCalledWith({ lineId: charge.id, kind: 'wht_deducted' })
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('JE-0262'))
    expect(onDone).toHaveBeenCalled()
  })

  it('keeps the sheet open with the reason when recording fails', async () => {
    api.bankItem.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'October 2026 is locked.',
        data: { reason: 'books_locked' },
      }),
    )
    const { onDone } = show()
    await userEvent.click(screen.getByRole('button', { name: 'Record ₦2,350.00 bank charges' }))
    expect(await screen.findByText(/October 2026 is locked/)).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('opens the clearing journal for anything else', async () => {
    const { onJournal } = show()
    await userEvent.click(screen.getByRole('button', { name: 'Clear with a journal' }))
    expect(onJournal).toHaveBeenCalled()
  })

  it('offers a Paystack payment the journal only', () => {
    show({ line: undefined, account: 'Paystack' })
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear with a journal' })).toBeInTheDocument()
  })

  it('says who can, without Accounting', () => {
    show({ canItem: false })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText(/Accounting/)).toBeInTheDocument()
  })
})
