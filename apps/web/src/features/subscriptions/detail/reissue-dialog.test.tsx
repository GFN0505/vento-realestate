import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ReissueDialog } from './reissue-dialog'
import { allocatedFixture } from './subscription.fixture'

const api = vi.hoisted(() => ({ reissueAllocation: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { subscriptions: api } },
}))

holdNetwork()

const sale = allocatedFixture()

function open(s = sale) {
  const onClose = vi.fn()
  renderWithMe(<ReissueDialog s={s} onClose={onClose} onShare={vi.fn()} />, testMe('sales'))
  return { onClose, dialog: screen.getByRole('alertdialog') }
}

beforeEach(() => {
  api.reissueAllocation.mockReset()
  toasts.success.mockReset()
})

describe('Reissue letter', () => {
  it('says what the next version is and how many a letter may have', () => {
    const { dialog } = open()
    expect(dialog).toHaveAccessibleName('Reissue AL-0031?')
    expect(dialog).toHaveTextContent(
      "Version 2 uses today's payments and Victoria Gardens Phase 2's current terms. Version 1 is kept as superseded, and the allocation doesn't change. A letter can have up to 20 versions.",
    )
    expect(screen.getByLabelText('Why?')).toHaveFocus()
  })

  it('says the 20th version is the last', () => {
    const [al] = sale.allocationLetters
    if (!al) throw new Error('the fixture has its letter')
    const { dialog } = open({ ...sale, allocationLetters: [{ ...al, version: 19 }] })
    expect(dialog).toHaveTextContent('This is its last version: a letter can have 20.')
  })

  it('needs a reason before it reissues', async () => {
    const user = userEvent.setup()
    open()
    await user.click(screen.getByRole('button', { name: 'Reissue letter' }))
    expect(await screen.findByText('Say why, in a few words')).toBeVisible()
    expect(screen.getByLabelText('Why?')).toHaveFocus()
    expect(api.reissueAllocation).not.toHaveBeenCalled()
  })

  it('reissues with the reason and names the new version', async () => {
    const user = userEvent.setup()
    api.reissueAllocation.mockResolvedValue({
      subscription: sale,
      letter: { id: sale.id, number: 'AL-0031', version: 2, emailed: 'sent' },
    })
    const { onClose } = open()
    await user.type(screen.getByLabelText('Why?'), 'Buyer’s address corrected')
    await user.click(screen.getByRole('button', { name: 'Reissue letter' }))
    expect(api.reissueAllocation).toHaveBeenCalledWith({
      id: sale.id,
      expectedVersion: 4,
      reason: 'Buyer’s address corrected',
      emailLetter: true,
    })
    expect(toasts.success).toHaveBeenCalledWith(
      'Allocation letter reissued · AL-0031 v2',
      expect.anything(),
    )
    expect(onClose).toHaveBeenCalled()
  })
})
