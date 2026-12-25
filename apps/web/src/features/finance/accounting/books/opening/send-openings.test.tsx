import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PreviewApprovalOutput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { round } from './opening.fixture'
import { SendOpenings } from './send-openings'
import type { OpeningActions } from './use-opening-actions'

/** What `approvals.preview` does in each test: waits for ever, fails, or answers. */
const preview = vi.hoisted(() => ({
  run: (): Promise<unknown> => new Promise(() => {}),
}))
vi.mock('@/features/approvals/send/approval-preview', () => ({
  approvalPreviewQuery: () => ({
    queryKey: ['test-approval-preview'],
    queryFn: () => preview.run(),
    retry: false,
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()

const balanced = round({
  balanced: true,
  totals: { debits: '5500000.00', credits: '5500000.00', difference: '0.00' },
})
const soleOwner: PreviewApprovalOutput = {
  needed: true,
  chain: 'You are the only owner.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: true,
  pendingRequestId: null,
}
const withChain: PreviewApprovalOutput = {
  needed: true,
  chain: 'Needs approval by Owner.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

const send = vi.fn()
const actions = { send } as unknown as OpeningActions

function open() {
  renderWithMe(
    <SendOpenings
      r={balanced}
      companyName="Victoria Gardens Dev. Ltd"
      open
      onOpenChange={vi.fn()}
      actions={actions}
    />,
    testMe('owner'),
  )
}

beforeEach(() => {
  send.mockReset()
  send.mockResolvedValue({ notice: 'Opening balances posted', round: balanced })
  toast.success.mockReset()
  preview.run = () => new Promise(() => {})
})

describe('Send for approval on the opening balances', () => {
  it('asks the only owner to confirm the irreversible post, with the amount, before anything is sent', async () => {
    preview.run = async () => soleOwner
    open()
    expect(
      await screen.findByRole('alertdialog', { name: 'Post opening balances of ₦5,500,000.00?' }),
    ).toBeVisible()
    expect(screen.getByText(/This can't be undone/)).toBeVisible()
    expect(send).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Post opening balances' }))
    expect(send).toHaveBeenCalledWith(undefined)
  })

  it('sends the reason when someone else approves', async () => {
    preview.run = async () => withChain
    open()
    expect(await screen.findByText('Needs approval by Owner.')).toBeVisible()
    await userEvent.clear(screen.getByLabelText('Why?'))
    await userEvent.type(screen.getByLabelText('Why?'), 'From the audited accounts')
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(send).toHaveBeenCalledWith('From the audited accounts')
  })

  // For the only owner the server posts at once: Send stays off until the preview is known.
  it('does not let Send post while the approval preview is still loading', async () => {
    open()
    await userEvent.type(await screen.findByLabelText('Why?'), 'From the audited accounts')
    const button = screen.getByRole('button', { name: 'Send for approval' })
    await userEvent.click(button)
    expect(send).not.toHaveBeenCalled()
  })

  // The same when the preview failed, with Try again.
  it('does not let Send post when the approval preview failed to load', async () => {
    preview.run = async () => {
      throw new Error('preview failed')
    }
    open()
    await userEvent.type(await screen.findByLabelText('Why?'), 'From the audited accounts')
    // Let the failed read settle, so this is the failed state and not the loading one.
    await new Promise((resolve) => setTimeout(resolve, 50))
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  it('pre-fills Why? with what the opening balances are', async () => {
    preview.run = async () => withChain
    open()
    expect(await screen.findByLabelText('Why?')).toHaveValue(
      'Opening balances at 30 Nov 2026 from the old books',
    )
  })

  it('says what stopped it when the post is refused, and keeps the sheet open', async () => {
    preview.run = async () => withChain
    send.mockRejectedValue(new Error('The opening balances changed. Open them again.'))
    open()
    await screen.findByText('Needs approval by Owner.')
    await userEvent.clear(screen.getByLabelText('Why?'))
    await userEvent.type(screen.getByLabelText('Why?'), 'From the audited accounts')
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByLabelText('Why?')).toHaveValue('From the audited accounts')
    expect(toast.success).not.toHaveBeenCalled()
  })
})
