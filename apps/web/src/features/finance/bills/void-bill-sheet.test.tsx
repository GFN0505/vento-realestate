import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { billVoidedNotice } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { billFixture } from './bill.fixture'
import { VoidBillSheet, voidConsequence } from './void-bill-sheet'

const api = vi.hoisted(() => ({ void: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { finance: { bills: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const approved = billFixture({
  status: 'approved',
  version: 4,
  entry: { id: '0193a000-0000-7000-8000-000000000e01', number: 'JE-0215' },
  can: { edit: false, send: false, void: true },
})

function renderSheet(bill = approved) {
  const onClose = vi.fn()
  renderWithMe(<VoidBillSheet open bill={bill} onClose={onClose} />, testMe('finance'))
  return { onClose }
}

describe('Void bill', () => {
  it('says what voiding does, by state', () => {
    expect(voidConsequence(approved)).toMatch(/JE-0215 is reversed in the books today/)
    expect(voidConsequence(billFixture({ status: 'waiting' }))).toMatch(
      /approval request is cancelled/,
    )
  })

  it('frees goods to bill again only when the bill took some from its PO', () => {
    expect(voidConsequence(billFixture())).toMatch(/free to bill again/)
    const free = billFixture().lines.map((l) => ({ ...l, kind: 'project' as const }))
    expect(voidConsequence(billFixture({ lines: free }))).not.toMatch(/free to bill again/)
  })

  it('needs a reason before anything is sent', async () => {
    renderSheet()
    await userEvent.click(await screen.findByRole('button', { name: 'Void BILL-0001' }))
    expect(await screen.findByText(/Say why in at least 3 characters/)).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Reason' })).toHaveFocus()
    expect(api.void).not.toHaveBeenCalled()
  })

  it('voids against the version it read, then closes with the notice', async () => {
    api.void.mockResolvedValue({ ...approved, status: 'void' })
    const { onClose } = renderSheet()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Reason' }),
      'Duplicate invoice',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Void BILL-0001' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.void).toHaveBeenCalledWith({
      id: approved.id,
      version: 4,
      reason: 'Duplicate invoice',
    })
    expect(toasts.success).toHaveBeenCalledWith(billVoidedNotice('BILL-0001'))
  })

  it('keeps the reason when someone changed the bill first', async () => {
    api.void.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Someone changed this bill.',
        data: { reason: 'stale' },
      }),
    )
    const { onClose } = renderSheet()
    const reason = await screen.findByRole('textbox', { name: 'Reason' })
    await userEvent.type(reason, 'Duplicate invoice')
    await userEvent.click(screen.getByRole('button', { name: 'Void BILL-0001' }))
    expect(await screen.findByText(/now shows the latest/)).toBeVisible()
    expect(reason).toHaveValue('Duplicate invoice')
    expect(onClose).not.toHaveBeenCalled()
    // Not again on the version that was refused: it waits for the page's fresh read.
    expect(screen.getByRole('button', { name: 'Void BILL-0001' })).toBeDisabled()
  })
})
