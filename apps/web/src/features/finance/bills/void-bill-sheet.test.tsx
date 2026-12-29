import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { billVoidedNotice, type PreviewApprovalOutput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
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
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const approved = billFixture({
  status: 'approved',
  version: 4,
  entry: { id: '0193a000-0000-7000-8000-000000000e01', number: 'JE-0215' },
  can: { edit: false, send: false, void: true, pay: false, reversePayment: false },
})

const draft = billFixture({
  version: 4,
  can: { edit: true, send: true, void: true, pay: false, reversePayment: false },
})

/** Who approves the void, as approvals.preview reads it. */
const preview =
  (out: Partial<Extract<PreviewApprovalOutput, { needed: true }>>) => (queryClient: QueryClient) =>
    queryClient.setQueryData(
      orpc.approvals.preview.queryOptions({
        input: {
          actionKey: 'finance.bill.void',
          subject: { type: 'vendor_bill', id: approved.id },
          entityId: approved.entityId,
          ngnAmount: approved.total,
        },
      }).queryKey,
      {
        needed: true,
        chain: 'Needs approval by Finance or Owner.',
        policy: 'Void an approved bill of any amount needs Finance or Owner.',
        blocked: null,
        proceedsWithoutApprover: false,
        pendingRequestId: null,
        ...out,
      } as PreviewApprovalOutput,
    )

function renderSheet(bill = draft, seed?: (queryClient: QueryClient) => void) {
  const onClose = vi.fn()
  renderWithMe(
    <VoidBillSheet open bill={bill} onClose={onClose} />,
    testMe('finance'),
    undefined,
    seed,
  )
  return { onClose }
}

describe('Void bill', () => {
  it('says what voiding does, by state', () => {
    expect(voidConsequence(approved)).toBe(
      `Nothing changes until someone else approves. Then ₦4,214,000.00 comes off what you owe ${approved.vendor.name}, JE-0215 is reversed on that date, and what it billed on the PO can be billed again.`,
    )
    const free = approved.lines.map((l) => ({ ...l, kind: 'project' as const }))
    expect(voidConsequence({ ...approved, lines: free })).toBe(
      `Nothing changes until someone else approves. Then ₦4,214,000.00 comes off what you owe ${approved.vendor.name}, and JE-0215 is reversed on that date.`,
    )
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
    api.void.mockResolvedValue({
      bill: { ...draft, status: 'void' },
      notice: billVoidedNotice('BILL-0001'),
    })
    const { onClose } = renderSheet()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Reason' }),
      'Duplicate invoice',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Void BILL-0001' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.void).toHaveBeenCalledWith({
      id: draft.id,
      version: 4,
      reason: 'Duplicate invoice',
    })
    expect(toasts.success).toHaveBeenCalledWith(billVoidedNotice('BILL-0001'))
  })

  it('sends an approved bill’s void for approval, saying who approves it', async () => {
    api.void.mockResolvedValue({
      bill: { ...approved, can: { ...approved.can, void: false } },
      notice: 'Sent to Aisha Bello for approval',
    })
    const { onClose } = renderSheet(approved, preview({}))
    expect(await screen.findByText('Needs approval by Finance or Owner.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Void BILL-0001' })).toBeNull()
    await userEvent.type(screen.getByRole('textbox', { name: 'Reason' }), 'Wrong PO')
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.void).toHaveBeenCalledWith({ id: approved.id, version: 4, reason: 'Wrong PO' })
    expect(toasts.success).toHaveBeenCalledWith('Sent to Aisha Bello for approval')
  })

  it('holds Send for approval when nobody else can approve the void, and says why', async () => {
    const why =
      'Nobody else can approve this in Victoria Gardens Dev. Ltd. Ask an owner to add an approver to the rule.'
    renderSheet(approved, preview({ blocked: why }))
    expect(await screen.findByText(why)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
    // Nothing to fill in or read about a chain that can't run.
    expect(screen.queryByRole('textbox', { name: 'Reason' })).toBeNull()
    expect(screen.queryByText(/^Needs approval by/)).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('says, in words a phone can read, why Send is off while offline', async () => {
    renderSheet(approved, preview({}))
    await screen.findByText('Needs approval by Finance or Owner.')
    act(() => void window.dispatchEvent(new Event('offline')))
    const words = 'You’re offline. Send it when you’re back online.'
    expect(screen.getByText(words)).toBeVisible()
    const send = screen.getByRole('button', { name: 'Send for approval' })
    expect(send).toBeDisabled()
    expect(send).toHaveAccessibleDescription(words)
    act(() => void window.dispatchEvent(new Event('online')))
  })

  it('tells an owner to add an approver, with the link, not to ask an owner', async () => {
    const why =
      'Nobody else can approve this in Victoria Gardens Dev. Ltd. Ask an owner to add an approver to the rule.'
    renderWithMe(
      <VoidBillSheet open bill={approved} onClose={vi.fn()} />,
      testMe('owner'),
      undefined,
      preview({ blocked: why }),
    )
    const link = await screen.findByRole('link', { name: 'Add another approver to the rule.' })
    expect(link.closest('p')).toHaveTextContent(
      'Nobody else can approve this in Victoria Gardens Dev. Ltd. Add another approver to the rule.',
    )
    expect(screen.queryByText(/Ask an owner/)).toBeNull()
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
