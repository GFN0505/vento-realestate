import { ORPCError } from '@orpc/client'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseChecklist, CompanyLock } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { check, checklist, company, HELD, lockedEvent } from './close.fixture'
import { LockSheet } from './lock-sheet'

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
beforeEach(() => {
  api.lock.mockReset()
})

const me = testMe('finance', { features: [{ key: 'finance.close', earlyAccess: true }] })
const DECEMBER = { from: '2026-12-01', through: '2026-12-31', label: 'December 2026' }
const refused = (reason: string, message: string) =>
  new ORPCError('CONFLICT', { message, data: { reason } })

type Data = { c: CompanyLock; list: CloseChecklist }
const onClose = vi.fn()
let set: (next: Data) => void = () => {}

/** The sheet over data the test can swap, as a background read would. */
function Harness(start: Data) {
  const [data, setData] = useState<Data>(start)
  set = setData
  return <LockSheet c={data.c} checklist={data.list} open onClose={onClose} />
}

function sheet(list: CloseChecklist = checklist(), c: CompanyLock = company()) {
  onClose.mockReset()
  renderWithMe(<Harness c={c} list={list} />, me)
  const swap = (next: Partial<Data>) => act(() => set({ c: next.c ?? c, list: next.list ?? list }))
  return { swap, onClose }
}

const lockButton = (name = 'Lock November') => screen.getByRole('button', { name })

describe('the Lock sheet keeps what it opened on', () => {
  it('shows each open item’s figure', () => {
    sheet()
    expect(within(screen.getByRole('dialog')).getByText('₦14,000,000.00')).toBeVisible()
  })

  it('a background read for the next month doesn’t move it, and the lock says what it saw', async () => {
    api.lock.mockResolvedValue({ company: company(), notice: 'Locked' })
    const { swap } = sheet()
    swap({
      c: company({ lockable: ['2026-11-30', '2026-12-31'] }),
      list: checklist({ span: DECEMBER, items: [check()] }),
    })
    expect(screen.getByRole('dialog', { name: /^Lock November 2026/ })).toBeVisible()
    await userEvent.type(screen.getByLabelText(/^Reason to lock/), 'Held cash is with compliance')
    await userEvent.click(lockButton())
    await waitFor(() =>
      expect(api.lock).toHaveBeenCalledWith(
        expect.objectContaining({ through: '2026-11-30', seenLockedThrough: '2026-10-31' }),
      ),
    )
  })

  it('says the month got locked meanwhile, and offers the next only as a choice', async () => {
    api.lock.mockRejectedValue(refused('lock_changed', 'The lock changed while you were here.'))
    const { swap } = sheet(checklist({ items: [check()] }))
    await userEvent.click(lockButton())
    await screen.findByText('The lock changed while you were here.')
    const tunde = lockedEvent({ through: '2026-11-30', by: 'Tunde Ola' })
    swap({
      c: company({ lockedThrough: '2026-11-30', history: [tunde], lockable: ['2026-12-31'] }),
      list: checklist({ span: DECEMBER, items: [check()] }),
    })
    expect(await screen.findByText('November 2026 was just locked by Tunde Ola.')).toBeVisible()
    expect(screen.getByRole('dialog', { name: /^Lock November 2026/ })).toBeVisible()
    expect(lockButton()).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Lock December instead' }))
    expect(screen.getByRole('dialog', { name: /^Lock December 2026/ })).toBeVisible()
    expect(lockButton('Lock December')).toBeEnabled()
  })

  it('takes the new list for the same month after “the list changed”, marking what moved', async () => {
    api.lock.mockRejectedValue(refused('checklist_changed', 'The open items changed.'))
    const { swap } = sheet()
    await userEvent.type(screen.getByLabelText(/^Reason to lock/), 'Held cash is with compliance')
    await userEvent.click(lockButton())
    await screen.findByText('The open items changed.')
    swap({ list: checklist({ items: [check(), { ...HELD, amount: '9000000.00' }] }) })
    const dialog = screen.getByRole('dialog')
    expect(await within(dialog).findByText('₦9,000,000.00')).toBeVisible()
    expect(within(dialog).getByText('Changed')).toBeVisible()
    expect(screen.getByLabelText(/^Reason to lock/)).toHaveValue('Held cash is with compliance')
  })

  it('shows and focuses the reason when the server asks for one the list didn’t', async () => {
    const message = "Say why you're locking with 1 open item."
    api.lock.mockRejectedValue(
      new ORPCError('BAD_REQUEST', { message, data: { reason: 'reason_required' } }),
    )
    sheet(checklist({ items: [check()] }))
    expect(screen.queryByLabelText(/^Reason to lock/)).toBeNull()
    await userEvent.click(lockButton())
    const reason = await screen.findByLabelText(/^Reason to lock/)
    await waitFor(() => expect(reason).toHaveFocus())
    expect(reason).toHaveAccessibleDescription(message)
  })

  it('names both months on a two-month lock', () => {
    sheet(
      checklist({
        span: { from: '2026-10-01', through: '2026-11-30', label: 'October–November 2026' },
        items: [check()],
      }),
    )
    expect(lockButton('Lock October–November')).toBeEnabled()
  })
})
