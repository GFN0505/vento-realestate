import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PreviewApprovalOutput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ReverseRemittanceSheet } from './reverse-remittance-sheet'
import { REMITTANCE, REQUEST, remittanceFixture, VG } from './taxes.fixture'

const api = vi.hoisted(() => ({ reverse: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: { ...real.client, finance: { taxes: { reverseRemittance: api.reverse } } },
  }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const remittance = remittanceFixture()

function open(preview: PreviewApprovalOutput) {
  const onClose = vi.fn()
  renderWithMe(
    <ReverseRemittanceSheet
      open
      remittance={remittance}
      entityId={VG}
      authorityLabel="NRS"
      onClose={onClose}
    />,
    testMe('finance'),
    undefined,
    (qc: QueryClient) =>
      qc.setQueryData(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: 'finance.wht_remittance.reverse',
            subject: { type: 'wht_remittance', id: REMITTANCE },
            entityId: VG,
            ngnAmount: remittance.amount,
          },
        }).queryKey,
        preview,
      ),
  )
  return onClose
}

const needs = (blocked: string | null = null): PreviewApprovalOutput => ({
  needed: true,
  chain: 'Needs approval by Finance or Owner.',
  policy: '',
  blocked,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
})

const send = () => screen.getByRole('button', { name: 'Send for approval' })

describe('Reverse remittance', () => {
  it('says what reversing does, the remittance, and who approves it', async () => {
    open(needs())
    expect(
      await screen.findByRole('dialog', { name: 'Reverse the 15 Jan 2027 remittance?' }),
    ).toBeVisible()
    expect(screen.getByText('Nothing changes until someone else approves.')).toBeVisible()
    expect(
      screen.getByText(
        'Then ₦892,000.00 goes back on WHT owed to the NRS and JE-0240 is reversed that day.',
      ),
    ).toBeVisible()
    expect(
      screen.getByText('WHT-CN-0001 to WHT-CN-0002 are cancelled. None had been emailed.'),
    ).toBeVisible()
    expect(
      screen.getByText(
        '₦892,000.00 · paid 15 Jan 2027 · Wema ··6789 · ref NRS-WHT-2027-01-0048817',
      ),
    ).toBeVisible()
    expect(screen.getByText('JE-0240 · WHT-CN-0001 to WHT-CN-0002 · by Aisha Bello')).toBeVisible()
    expect(screen.getByText('Needs approval by Finance or Owner.')).toBeVisible()
  })

  it('needs a reason, then sends it for approval and closes on the notice', async () => {
    api.reverse.mockResolvedValue({ notice: 'Sent to Olumide Bankole for approval' })
    const onClose = open(needs())
    await userEvent.click(await screen.findByRole('button', { name: 'Send for approval' }))
    expect(await screen.findByText(/Say why in at least 3 characters/)).toBeVisible()
    expect(api.reverse).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText('Reason'), 'Wrong reference')
    await userEvent.click(send())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.reverse).toHaveBeenCalledWith({
      remittanceId: REMITTANCE,
      reason: 'Wrong reference',
    })
    expect(toast.success).toHaveBeenCalledWith('Sent to Olumide Bankole for approval')
  })

  it('says why it can’t go when nobody else can approve, and keeps Send off', async () => {
    open(
      needs('Nobody else can approve this in Victoria Gardens Dev. Ltd. Ask an owner to add one.'),
    )
    expect(await screen.findByText(/Nobody else can approve this/)).toBeVisible()
    expect(screen.queryByLabelText('Reason')).toBeNull()
    expect(send()).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(send())
    expect(api.reverse).not.toHaveBeenCalled()
  })

  it('a reversal already waiting: the server’s words and the request, the reason kept', async () => {
    api.reverse.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'A reversal of this remittance is already waiting for approval.',
        data: { reason: 'reversal_pending', requestId: REQUEST },
      }),
    )
    const onClose = open(needs())
    await userEvent.type(await screen.findByLabelText('Reason'), 'Wrong reference')
    await userEvent.click(send())
    expect(await screen.findByText(/already waiting for approval/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(screen.getByLabelText('Reason')).toHaveValue('Wrong reference')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('books locked: the server’s words, nothing lost', async () => {
    api.reverse.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Books are locked through 31 Jan 2027, so the reversal can’t post.',
        data: { reason: 'books_locked' },
      }),
    )
    open(needs())
    await userEvent.type(await screen.findByLabelText('Reason'), 'Wrong reference')
    await userEvent.click(send())
    expect(await screen.findByText(/Books are locked through 31 Jan 2027/)).toBeVisible()
    expect(screen.getByLabelText('Reason')).toHaveValue('Wrong reference')
  })
})
