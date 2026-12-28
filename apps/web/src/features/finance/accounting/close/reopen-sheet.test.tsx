import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PreviewApprovalOutput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { company, REQUEST, VG } from './close.fixture'
import { PERIOD_REOPEN } from './close-waiting'
import { ReopenSheet } from './reopen-sheet'
import { reopenSubject } from './send-reopen'

const api = vi.hoisted(() => ({ reopen: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { accounting: { close: api } } }
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.reopen.mockReset()
  toast.success.mockReset()
})

const me = testMe('finance', { features: [{ key: 'finance.close', earlyAccess: true }] })
const twoLocked = company({
  lockedThrough: '2026-11-30',
  reopenable: [
    { from: '2026-11-01', label: 'November 2026' },
    { from: '2026-10-01', label: 'October 2026' },
  ],
})
const needsOwner: PreviewApprovalOutput = {
  needed: true,
  chain: 'Needs approval by Owner.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

function open(preview: PreviewApprovalOutput = needsOwner) {
  const onClose = vi.fn()
  renderWithMe(
    <ReopenSheet c={twoLocked} open onClose={onClose} />,
    me,
    undefined,
    (qc: QueryClient) => {
      qc.setQueryData(approvalPreviewQuery(PERIOD_REOPEN, reopenSubject(VG)).queryKey, preview)
    },
  )
  return onClose
}

describe('Reopen sheet', () => {
  it('says what reopening from a month reopens, later months with it', async () => {
    open()
    expect(screen.getByText(/^November 2026 reopens\./)).toBeVisible()
    await userEvent.selectOptions(screen.getByLabelText('Reopen from'), '2026-10-01')
    expect(screen.getByText(/^October and November 2026 reopen\./)).toBeVisible()
  })

  it('asks why, then sends it for approval with the month and the lock it saw', async () => {
    api.reopen.mockResolvedValue({
      company: {
        ...twoLocked,
        canReopen: false,
        reopenWaiting: { requestId: REQUEST, from: '2026-10-01', by: 'Tunde Ola' },
      },
      notice: 'Reopening sent for approval',
    })
    const onClose = open()
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(screen.getByLabelText('Reason')).toHaveAccessibleDescription(
      'Say why the months need to reopen',
    )
    await userEvent.selectOptions(screen.getByLabelText('Reopen from'), '2026-10-01')
    await userEvent.type(screen.getByLabelText('Reason'), 'Missed bank charges')
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    const send = await screen.findByRole('dialog', { name: 'Send for approval' })
    expect(send).toHaveTextContent('October and November 2026')
    expect(send).toHaveTextContent('Lock afterNothing locked')
    expect(send).toHaveTextContent('Needs approval by Owner.')
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Send for approval' }).at(-1) as HTMLElement,
    )
    await waitFor(() =>
      expect(api.reopen).toHaveBeenCalledWith({
        entityId: VG,
        from: '2026-10-01',
        seenLockedThrough: '2026-11-30',
        reason: 'Missed bank charges',
      }),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toast.success).toHaveBeenCalledWith('Reopening sent for approval')
  })

  it('brings a refusal about the months back to the sheet, the reason kept', async () => {
    const message =
      'The lock for Victoria Gardens Dev. Ltd changed while you were here. Check it and try again.'
    api.reopen.mockRejectedValue(
      new ORPCError('CONFLICT', { message, data: { reason: 'lock_changed' } }),
    )
    open()
    await userEvent.type(screen.getByLabelText('Reason'), 'Missed bank charges')
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    await screen.findByRole('dialog', { name: 'Send for approval' })
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Send for approval' }).at(-1) as HTMLElement,
    )
    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.getByLabelText('Reason')).toHaveValue('Missed bank charges')
  })

  it('confirms for the only owner, since it reopens at once', async () => {
    open({ ...needsOwner, proceedsWithoutApprover: true })
    await userEvent.type(screen.getByLabelText('Reason'), 'Missed bank charges')
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Reopen November 2026?' }),
    ).toHaveTextContent("You're the only owner, so November 2026 reopens now")
  })
})
