import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseChecklist, CompanyLock } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { check, checklist, company, HELD } from './close.fixture'
import { LockSheet } from './lock-sheet'
import { lockInputOf } from './use-lock'

const api = vi.hoisted(() => ({ lock: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { accounting: { close: api } } }
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
// Braces: a mock returned from beforeEach would be run as the test's teardown.
beforeEach(() => {
  api.lock.mockReset()
})

const me = testMe('finance', { features: [{ key: 'finance.close', earlyAccess: true }] })
const UNCHECKED = check({
  key: 'between_companies',
  state: 'unchecked',
  title: 'Between companies',
  amount: null,
})

function open(list: CloseChecklist = checklist(), c: CompanyLock = company()) {
  const onClose = vi.fn()
  renderWithMe(<LockSheet c={c} checklist={list} open onClose={onClose} />, me)
  return onClose
}

const refused = (reason: string, message: string) =>
  new ORPCError('CONFLICT', { message, data: { reason } })
const lock = () => screen.getByRole('button', { name: 'Lock November' })

async function lockWithReason() {
  await userEvent.type(screen.getByLabelText(/^Reason to lock/), 'Held cash is with compliance')
  await userEvent.click(lock())
}

describe('what a lock says it saw', () => {
  it('sends every open or unchecked item with its amount, never the done ones', () => {
    const input = lockInputOf(company(), checklist({ items: [check(), HELD, UNCHECKED] }))
    expect(input).toEqual({
      entityId: company().entityId,
      through: '2026-11-30',
      seenLockedThrough: '2026-10-31',
      seenOpen: 2,
      seenItems: [
        { key: 'aml_holds', amount: '14000000.00' },
        { key: 'between_companies', amount: null },
      ],
    })
  })

  it('asks why for an item that can’t be checked', async () => {
    api.lock.mockResolvedValue({ company: company(), notice: 'Locked' })
    open(checklist({ items: [check(), UNCHECKED] }))
    await lockWithReason()
    await waitFor(() =>
      expect(api.lock).toHaveBeenCalledWith(
        expect.objectContaining({
          seenOpen: 1,
          seenItems: [{ key: 'between_companies', amount: null }],
        }),
      ),
    )
  })
})

describe('where a refusal shows', () => {
  it('puts “say why” under the reason, not in the sheet’s alert', async () => {
    const message = "Say why you're locking with 1 open item."
    api.lock.mockRejectedValue(
      new ORPCError('BAD_REQUEST', { message, data: { reason: 'reason_required' } }),
    )
    open()
    await lockWithReason()
    const reason = screen.getByLabelText(/^Reason to lock/)
    await waitFor(() => expect(reason).toHaveAccessibleDescription(message))
    expect(reason).toHaveFocus()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it.each([
    ['lock_changed', 'The lock changed while you were here. Check it and try again.', true],
    ['checklist_changed', '3 items are open now, not 1. Check the list and lock again.', true],
    ['already_locked', 'November 2026 is already locked for Victoria Gardens Dev. Ltd.', false],
    ['catching_up', 'Vento Real Estate is still posting records.', false],
  ])('shows %s in the sheet and keeps the reason', async (reason, message, canRetry) => {
    api.lock.mockRejectedValue(refused(reason, message))
    const onClose = open()
    await lockWithReason()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByLabelText(/^Reason to lock/)).toHaveValue('Held cash is with compliance')
    expect(lock().hasAttribute('disabled')).toBe(!canRetry)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('lets the same Lock be pressed again after an answer with no reason', async () => {
    api.lock.mockRejectedValueOnce(new Error('Failed to fetch'))
    api.lock.mockResolvedValue({ company: company(), notice: 'Locked' })
    const onClose = open()
    await lockWithReason()
    await screen.findByRole('alert')
    await userEvent.click(lock())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.lock).toHaveBeenCalledTimes(2)
  })

  it('says why its Lock is off to someone who can only look', () => {
    open(checklist(), company({ canLock: false, canReopen: false }))
    expect(lock()).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent(/Only|can't/)
  })
})
