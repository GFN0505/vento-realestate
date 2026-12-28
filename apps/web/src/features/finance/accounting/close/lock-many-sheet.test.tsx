import { ORPCError } from '@orpc/client'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseOverview } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { check, checklist, HELD, VG } from './close.fixture'
import { LockManySheet } from './lock-many-sheet'
import { LISTS, loaded, overview, PV, ROWS } from './overview.fixture'
import type { RowList } from './use-overview-lists'

const api = vi.hoisted(() => ({ lockMany: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { accounting: { close: api } } }
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, search }: { children: ReactNode; search?: unknown }) => (
    <a href="/" data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

holdNetwork()
beforeEach(() => {
  api.lockMany.mockReset()
})

const me = testMe('finance', { features: [{ key: 'finance.close', earlyAccess: true }] })
const REASON = 'Held cash is with compliance'

type Data = { overview: CloseOverview; lists: ReadonlyMap<string, RowList> }
let set: (next: Data) => void = () => {}
const onClose = vi.fn()

function Harness(start: Data) {
  const [data, setData] = useState<Data>(start)
  set = setData
  return <LockManySheet overview={data.overview} lists={data.lists} open onClose={onClose} />
}

function sheet(start: Data = { overview: overview(), lists: loaded() }) {
  onClose.mockReset()
  renderWithMe(<Harness {...start} />, me)
  return (next: Data) => act(() => set(next))
}

const lock = () => screen.getByRole('button', { name: 'Lock November for 2 companies' })
const toLock = () => screen.getByRole('list', { name: 'Companies to lock' })

describe('Lock many', () => {
  it('lists each company with its open count, and the ones it won’t lock with why', () => {
    sheet()
    expect(screen.getByRole('dialog', { name: 'Lock November 2026?' })).toBeVisible()
    expect(within(toLock()).getByText('1 open item')).toBeVisible()
    expect(within(toLock()).getByText('All done')).toBeVisible()
    expect(within(toLock()).getByText('Locks October–November 2026')).toBeVisible()
    const skipped = screen.getByRole('list', { name: 'Won’t be locked' })
    expect(within(skipped).getByText("Its books haven't started.")).toBeVisible()
    expect(within(skipped).getByText('Already locked through 30 Nov 2026.')).toBeVisible()
  })

  it('waits for every checklist before offering to lock', () => {
    const swap = sheet({ overview: overview(), lists: loaded({ [PV]: 'failed' }) })
    expect(screen.getByRole('button', { name: 'Lock November' })).toBeDisabled()
    swap({ overview: overview(), lists: loaded() })
    expect(lock()).toBeEnabled()
  })

  it('asks one reason when a company has open items, and keeps the cursor there', async () => {
    sheet()
    await userEvent.click(lock())
    const reason = screen.getByLabelText('Reason to lock with 1 open item')
    expect(reason).toHaveAccessibleDescription("Say why you're locking with 1 open item.")
    expect(reason).toHaveFocus()
    expect(api.lockMany).not.toHaveBeenCalled()
  })

  it('asks no reason when everything is done', async () => {
    api.lockMany.mockResolvedValue({ results: [], notice: 'November 2026 locked for 1 company' })
    const clean = { ...LISTS, [VG]: checklist({ items: [check()] }) }
    sheet({ overview: overview(), lists: loaded(clean) })
    expect(screen.queryByLabelText(/^Reason to lock/)).toBeNull()
    await userEvent.click(lock())
    await waitFor(() =>
      expect(api.lockMany).toHaveBeenCalledWith(
        expect.not.objectContaining({ reason: expect.anything() }),
      ),
    )
  })

  it('stays on what it opened with while the page reads again', async () => {
    api.lockMany.mockResolvedValue({ results: [], notice: 'Locked' })
    const swap = sheet()
    swap({
      overview: overview([ROWS.victoria]),
      lists: loaded({ [VG]: checklist({ items: [check(), HELD, { ...HELD, key: 'suspense' }] }) }),
    })
    expect(lock()).toBeVisible()
    await userEvent.type(screen.getByLabelText(/^Reason to lock/), REASON)
    await userEvent.click(lock())
    await waitFor(() => expect(api.lockMany).toHaveBeenCalled())
    const input = api.lockMany.mock.calls[0]?.[0]
    expect(input.companies.map((c: { seenOpen: number }) => c.seenOpen)).toEqual([1, 0])
    expect(input.reason).toBe(REASON)
  })

  it('shows what happened to each company, the ones it didn’t send too', async () => {
    api.lockMany.mockResolvedValue({
      results: [
        {
          entityId: VG,
          companyName: 'Victoria Gardens Dev. Ltd',
          outcome: 'locked',
          message: null,
        },
        {
          entityId: PV,
          companyName: 'Parkview Residences SPV Ltd',
          outcome: 'skipped',
          message: '1 item is open now, not 0. Check the list and lock again.',
        },
      ],
      notice: 'November 2026 locked for Victoria Gardens Dev. Ltd. 1 company skipped',
    })
    sheet()
    await userEvent.type(screen.getByLabelText(/^Reason to lock/), REASON)
    await userEvent.click(lock())
    const heading = await screen.findByRole('heading', {
      name: 'November 2026 locked for Victoria Gardens Dev. Ltd. 1 company skipped',
    })
    expect(heading).toHaveFocus()
    const rows = within(screen.getByRole('list', { name: 'What happened' })).getAllByRole(
      'listitem',
    )
    expect(rows.map((r) => r.textContent)).toEqual([
      'Victoria Gardens Dev. LtdLocked',
      'Parkview Residences SPV LtdSkipped1 item is open now, not 0. Check the list and lock again.',
      'Lekki Pearl Estates LtdAlready locked',
      "Ikoyi Crest LtdWon’t be lockedIts books haven't started.",
    ])
    expect(screen.getByRole('link', { name: 'Parkview Residences SPV Ltd' })).toHaveAttribute(
      'data-search',
      JSON.stringify({ entity: PV, through: '2026-11-30' }),
    )
    // The sheet shows the answer itself: no toast over it, and its title says what it is.
    expect(screen.getByRole('dialog', { name: 'What happened' })).toBeVisible()
    expect(toast.success).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalled()
  })

  it.each([
    ['a dropped connection', new Error('Failed to fetch'), true],
    [
      'a project-limited member',
      new ORPCError('FORBIDDEN', {
        message: 'Month locking is kept per company. Ask for access to whole companies.',
        data: { reason: 'company_level_required' },
      }),
      false,
    ],
  ])('keeps the reason through %s, and says whether to try again', async (_, error, retry) => {
    api.lockMany.mockRejectedValue(error)
    sheet()
    await userEvent.type(screen.getByLabelText(/^Reason to lock/), REASON)
    await userEvent.click(lock())
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByLabelText(/^Reason to lock/)).toHaveValue(REASON)
    expect(lock().hasAttribute('disabled')).toBe(!retry)
    expect(onClose).not.toHaveBeenCalled()
  })
})
