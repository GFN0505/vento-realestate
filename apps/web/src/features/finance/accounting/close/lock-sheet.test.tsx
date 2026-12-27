import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseChecklist } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { check, checklist, company, HELD, VG } from './close.fixture'
import { LockSheet } from './lock-sheet'

const api = vi.hoisted(() => ({ lock: vi.fn() }))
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
  api.lock.mockReset()
  toast.success.mockReset()
})

const me = testMe('finance', { features: [{ key: 'finance.close', earlyAccess: true }] })
const onClose = vi.fn()

function open(list: CloseChecklist, c = company()) {
  onClose.mockReset()
  renderWithMe(<LockSheet c={c} checklist={list} open onClose={onClose} />, me)
  return screen.getByRole('dialog', { name: `Lock November 2026 for ${c.companyName}?` })
}

const refused = (reason: string, message: string) =>
  new ORPCError('CONFLICT', { message, data: { reason } })

describe('Lock sheet', () => {
  it('locks with nothing open without asking why, and says what stops', async () => {
    api.lock.mockResolvedValue({
      company: company(),
      notice: 'November 2026 locked for Victoria Gardens Dev. Ltd',
    })
    const sheet = open(checklist({ items: [check()] }))
    expect(sheet).toHaveTextContent('Anything dated 1–30 Nov 2026')
    expect(screen.queryByLabelText(/^Reason to lock/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Lock November' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.lock).toHaveBeenCalledWith({
      entityId: VG,
      through: '2026-11-30',
      seenLockedThrough: '2026-10-31',
      seenOpen: 0,
      seenItems: [],
    })
    expect(toast.success).toHaveBeenCalledWith('November 2026 locked for Victoria Gardens Dev. Ltd')
  })

  it('asks why with open items, and sends each open item as seen', async () => {
    api.lock.mockResolvedValue({ company: company(), notice: 'Locked' })
    open(checklist())
    expect(screen.getByText('1 item is still open.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Lock November' }))
    const reason = screen.getByLabelText('Reason to lock with 1 open item')
    expect(reason).toHaveAccessibleDescription("Say why you're locking with 1 open item.")
    expect(reason).toHaveFocus()
    expect(api.lock).not.toHaveBeenCalled()
    await userEvent.type(reason, 'Held cash is with compliance')
    await userEvent.click(screen.getByRole('button', { name: 'Lock November' }))
    await waitFor(() =>
      expect(api.lock).toHaveBeenCalledWith(
        expect.objectContaining({
          seenOpen: 1,
          seenItems: [{ key: 'aml_holds', amount: HELD.amount }],
          reason: 'Held cash is with compliance',
        }),
      ),
    )
  })

  it('keeps the reason when the list changed meanwhile, and lets them lock again', async () => {
    const message = 'The open items changed since you looked. Check the list and lock again.'
    api.lock.mockRejectedValue(refused('checklist_changed', message))
    open(checklist())
    const reason = screen.getByLabelText('Reason to lock with 1 open item')
    await userEvent.type(reason, 'Held cash is with compliance')
    await userEvent.click(screen.getByRole('button', { name: 'Lock November' }))
    expect(await screen.findByText(message)).toBeVisible()
    expect(reason).toHaveValue('Held cash is with compliance')
    expect(screen.getByRole('button', { name: 'Lock November' })).toBeEnabled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says a refusal that settles it in the sheet and turns Lock off', async () => {
    const message =
      'Reopening October 2026 is waiting for approval. Cancel the request to lock instead.'
    api.lock.mockRejectedValue(refused('reopen_waiting', message))
    open(checklist({ items: [check()] }))
    await userEvent.click(screen.getByRole('button', { name: 'Lock November' }))
    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Lock November' })).toBeDisabled()
  })

  it('says why up front when the company can’t lock now', () => {
    open(checklist(), company({ canLock: false, blocked: 'archived' }))
    expect(
      screen.getByText(
        "Victoria Gardens Dev. Ltd is archived, so its months can't be locked or reopened.",
      ),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Lock November' })).toBeDisabled()
  })
})
