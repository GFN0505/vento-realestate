import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { AllocateDialog } from './allocate-dialog'
import { allocatedFixture, subscriptionFixture } from './subscription.fixture'

const api = vi.hoisted(() => ({ allocate: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { subscriptions: api } },
}))

holdNetwork()

const sale = subscriptionFixture()
const letter = (emailed: 'sent' | 'skipped' | 'failed') => ({
  subscription: allocatedFixture(),
  letter: { id: sale.id, number: 'AL-0031', version: 1, emailed },
})

function open(s = sale) {
  const onClose = vi.fn()
  const onShare = vi.fn()
  renderWithMe(<AllocateDialog s={s} onClose={onClose} onShare={onShare} />, testMe('sales'))
  return { onClose, onShare, dialog: screen.getByRole('alertdialog') }
}

beforeEach(() => {
  api.allocate.mockReset()
  toasts.success.mockReset()
  toasts.error.mockReset()
})

describe('Issue allocation letter’s confirm', () => {
  it('asks who gets which unit, says what they paid and that there is no undo', () => {
    const { dialog } = open()
    expect(dialog).toHaveAccessibleName('Allocate A-14 to Adaeze Okonkwo?')
    expect(dialog).toHaveTextContent(
      "Adaeze Okonkwo has paid 52% (₦46,450,000.00 of ₦89,250,000.00). This issues an allocation letter and marks A-14 allocated. It can't be undone",
    )
    expect(screen.getByRole('button', { name: 'Not now' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Allocate A-14' })).toBeEnabled()
  })

  it('emails the letter unless switched off, and says where it went', async () => {
    const user = userEvent.setup()
    api.allocate.mockResolvedValue(letter('sent'))
    const { onClose } = open()
    expect(
      screen.getByRole('switch', { name: 'Email the letter to a•••@example.com' }),
    ).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Allocate A-14' }))
    expect(api.allocate).toHaveBeenCalledWith({
      id: sale.id,
      expectedVersion: 4,
      emailLetter: true,
    })
    expect(toasts.success).toHaveBeenCalledWith(
      'Allocation letter AL-0031 emailed to Adaeze Okonkwo',
      expect.objectContaining({ action: undefined }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('offers Share in the toast when the letter was not emailed', async () => {
    const user = userEvent.setup()
    api.allocate.mockResolvedValue(letter('skipped'))
    const { onShare } = open()
    await user.click(screen.getByRole('switch', { name: 'Email the letter to a•••@example.com' }))
    await user.click(screen.getByRole('button', { name: 'Allocate A-14' }))
    expect(api.allocate).toHaveBeenCalledWith(expect.objectContaining({ emailLetter: false }))
    const [text, options] = toasts.success.mock.calls[0] ?? []
    expect(text).toBe('A-14 allocated · AL-0031')
    options.action.onClick()
    expect(onShare).toHaveBeenCalledWith(1)
  })

  it('asks to share when the email was on but the server found no email', async () => {
    const user = userEvent.setup()
    api.allocate.mockResolvedValue(letter('skipped'))
    open()
    await user.click(screen.getByRole('button', { name: 'Allocate A-14' }))
    expect(toasts.success).toHaveBeenCalledWith(
      'A-14 allocated · AL-0031. Adaeze Okonkwo has no email on file, so share the letter.',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Share' }) }),
    )
  })

  it('turns the email off, and keeps it off, when the buyer has no email on file', async () => {
    const user = userEvent.setup()
    api.allocate.mockResolvedValue(letter('skipped'))
    open(subscriptionFixture({ buyer: { ...sale.buyer, emailMasked: null } }))
    const email = screen.getByRole('switch', { name: 'Email the letter' })
    expect(email).not.toBeChecked()
    expect(email).toBeDisabled()
    expect(email).toHaveAccessibleDescription('No email on file. Share it after.')
    await user.click(screen.getByRole('button', { name: 'Allocate A-14' }))
    expect(api.allocate).toHaveBeenCalledWith(expect.objectContaining({ emailLetter: false }))
    expect(toasts.success).toHaveBeenCalledWith(
      'A-14 allocated · AL-0031',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Share' }) }),
    )
  })

  it('says the email failed but the unit is allocated', async () => {
    const user = userEvent.setup()
    api.allocate.mockResolvedValue(letter('failed'))
    open()
    await user.click(screen.getByRole('button', { name: 'Allocate A-14' }))
    expect(toasts.error).toHaveBeenCalledWith(
      "A-14 allocated. The letter wasn't emailed. Share it or try again.",
      expect.objectContaining({ action: expect.objectContaining({ label: 'Share' }) }),
    )
  })

  it('shows held AML cash as not counted', () => {
    open(subscriptionFixture({ money: { held: '6000000.00' } }))
    expect(screen.getByRole('note')).toHaveTextContent(
      "₦6,000,000.00 is held for AML review and isn't counted.",
    )
  })

  it('keeps the dialog open with the server’s reason when it is refused', async () => {
    const user = userEvent.setup()
    api.allocate.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: '₦12,600,000.00 overdue since 1 Oct 2026. Allocation waits until it’s paid.',
        data: { reason: 'overdue' },
      }),
    )
    const { onClose } = open()
    await user.click(screen.getByRole('button', { name: 'Allocate A-14' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/overdue since 1 Oct 2026/)
    expect(onClose).not.toHaveBeenCalled()
  })
})
