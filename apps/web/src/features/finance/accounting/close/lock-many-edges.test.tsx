import { ORPCError } from '@orpc/client'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  type CloseOverview,
  LOCK_MANY_HIDDEN_MESSAGE,
  LOCK_MANY_HIDDEN_NAME,
  lockManyInput,
} from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { check, checklist, HELD, VG } from './close.fixture'
import { LockManySheet } from './lock-many-sheet'
import { LISTS, loaded, overview, PV, ROWS, row } from './overview.fixture'
import { lockManyInputOf, lockManyPlan } from './use-lock-many'
import type { RowList } from './use-overview-lists'

const api = vi.hoisted(() => ({ lockMany: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { accounting: { close: api } } }
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

holdNetwork()
beforeEach(() => {
  api.lockMany.mockReset()
})

const me = testMe('finance', { features: [{ key: 'finance.close', earlyAccess: true }] })
const REASON = 'Held cash is with compliance'
const OK = { results: [], notice: 'November 2026 locked for 2 companies' }

type Data = { overview: CloseOverview; lists: ReadonlyMap<string, RowList>; open: boolean }
let set: (next: Partial<Data>) => void = () => {}
const onClose = vi.fn()

function Harness(start: Data) {
  const [data, setData] = useState<Data>(start)
  set = (next) => setData((d) => ({ ...d, ...next }))
  return <LockManySheet {...data} onClose={onClose} />
}

function sheet(start: Partial<Data> = {}) {
  onClose.mockReset()
  renderWithMe(<Harness overview={overview()} lists={loaded()} open {...start} />, me)
  return (next: Partial<Data>) => act(() => set(next))
}

const lock = () => screen.getByRole('button', { name: 'Lock November for 2 companies' })
const reason = () => screen.getByLabelText(/^Reason to lock/)
async function lockWithReason() {
  await userEvent.type(reason(), REASON)
  await userEvent.click(lock())
}

describe('Lock many, whole-call refusals', () => {
  it('shows the rate limit’s words, keeps the reason and lets the same press go again', async () => {
    api.lockMany.mockRejectedValueOnce(
      new ORPCError('TOO_MANY_REQUESTS', {
        status: 429,
        message: 'Too many tries. Wait a minute.',
      }),
    )
    api.lockMany.mockResolvedValue(OK)
    sheet()
    await lockWithReason()
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries. Wait a minute.')
    expect(reason()).toHaveValue(REASON)
    await userEvent.click(lock())
    expect(await screen.findByRole('heading', { name: OK.notice })).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(api.lockMany).toHaveBeenCalledTimes(2)
  })

  it('turns Lock off for a month that isn’t a month-end, and back on at the next opening', async () => {
    api.lockMany.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: 'Pick the last day of a month.',
        data: { reason: 'not_month_end' },
      }),
    )
    const swap = sheet()
    await lockWithReason()
    expect(await screen.findByRole('alert')).toHaveTextContent('Pick the last day of a month.')
    expect(lock()).toBeDisabled()
    swap({ open: false })
    swap({ open: true })
    expect(lock()).toBeEnabled()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(reason()).toHaveValue(REASON)
  })

  it('turns Lock off while offline, and on again when back', () => {
    sheet()
    act(() => void window.dispatchEvent(new Event('offline')))
    expect(screen.getByRole('alert')).toHaveTextContent("You're offline.")
    expect(lock()).toBeDisabled()
    act(() => void window.dispatchEvent(new Event('online')))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lock()).toBeEnabled()
  })
})

describe('Lock many, while it’s locking', () => {
  it('sends one call from the keyboard, and can’t be cancelled or escaped', async () => {
    api.lockMany.mockReturnValue(new Promise(() => {}))
    sheet()
    await userEvent.type(reason(), REASON)
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    expect(await screen.findByRole('button', { name: 'Locking…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
    expect(api.lockMany).toHaveBeenCalledTimes(1)
  })

  it('keeps the reason for a skipped company when Back closed the sheet before the answer', async () => {
    let answer: (v: unknown) => void = () => {}
    api.lockMany.mockReturnValue(new Promise((r) => (answer = r)))
    const swap = sheet()
    await lockWithReason()
    swap({ open: false })
    await act(async () =>
      answer({
        results: [
          { entityId: VG, companyName: 'Victoria', outcome: 'skipped', message: 'Lock again.' },
        ],
        notice: 'No companies locked',
      }),
    )
    swap({ open: true })
    expect(reason()).toHaveValue(REASON)
  })
})

describe('Lock many, each company’s result', () => {
  it('words an already locked company, and never links one it can’t name', async () => {
    api.lockMany.mockResolvedValue({
      results: [
        { entityId: VG, companyName: 'Victoria', outcome: 'already', message: 'Already there.' },
        {
          entityId: PV,
          companyName: LOCK_MANY_HIDDEN_NAME,
          outcome: 'skipped',
          message: LOCK_MANY_HIDDEN_MESSAGE,
        },
      ],
      notice: 'No companies locked',
    })
    sheet()
    await lockWithReason()
    const list = await screen.findByRole('list', { name: 'What happened' })
    const [victoria, hidden] = within(list).getAllByRole('listitem')
    expect(victoria).toHaveTextContent('VictoriaAlready lockedAlready there.')
    expect(within(hidden as HTMLElement).queryByRole('link')).toBeNull()
    expect(screen.getByRole('button', { name: 'Done' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Lock / })).toBeNull()
  })

  it('looks again at the next opening instead of showing the last answer', async () => {
    api.lockMany.mockResolvedValue(OK)
    const swap = sheet()
    await lockWithReason()
    await screen.findByRole('heading', { name: OK.notice })
    swap({ open: false })
    swap({ open: true })
    expect(lock()).toBeVisible()
    expect(screen.queryByRole('list', { name: 'What happened' })).toBeNull()
    expect(reason()).toHaveValue('')
  })
})

describe('Lock many, frozen on what it opened with', () => {
  it('keeps a company that another person locked meanwhile, sending what it saw', async () => {
    api.lockMany.mockResolvedValue(OK)
    const swap = sheet()
    swap({
      overview: overview([
        row({ lockedThrough: '2026-11-30', next: null, blocked: 'nothing_ended' }),
        ROWS.parkview,
      ]),
      lists: loaded({ [PV]: 'failed' }),
    })
    await lockWithReason()
    await waitFor(() => expect(api.lockMany).toHaveBeenCalled())
    expect(api.lockMany.mock.calls[0]?.[0].companies).toMatchObject([
      { entityId: VG, seenLockedThrough: '2026-10-31', seenOpen: 1 },
      { entityId: PV, seenLockedThrough: null, seenOpen: 0 },
    ])
  })

  it('leaves out a company whose checklist failed, and says why in the sheet and the result', async () => {
    api.lockMany.mockResolvedValue({ results: [], notice: 'Locked' })
    sheet({ lists: loaded({ [VG]: checklist({ items: [check(), HELD] }), [PV]: 'failed' }) })
    const why = "Its checklist couldn't load. Lock it on its own."
    expect(screen.getByRole('list', { name: 'Won’t be locked' })).toHaveTextContent(why)
    await userEvent.type(reason(), REASON)
    await userEvent.click(screen.getByRole('button', { name: 'Lock November for 1 company' }))
    expect(await screen.findByRole('list', { name: 'What happened' })).toHaveTextContent(why)
    expect(api.lockMany.mock.calls[0]?.[0].companies).toHaveLength(1)
  })

  it('offers nothing when every checklist failed', () => {
    sheet({ lists: loaded({ [VG]: 'failed', [PV]: 'failed' }) })
    expect(screen.getByRole('button', { name: 'Lock November' })).toBeDisabled()
    expect(screen.queryByLabelText(/^Reason to lock/)).toBeNull()
    expect(screen.queryByRole('list', { name: 'Companies to lock' })).toBeNull()
  })
})

describe('what Lock many sends', () => {
  it('is a call the server accepts for more than 50 companies', () => {
    const ids = Array.from(
      { length: 51 },
      (_, i) => `01900000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    )
    const rows = ids.map((id) => row({ entityId: id }))
    const lists = loaded(
      Object.fromEntries(ids.map((id) => [id, LISTS[VG] ?? checklist({ entityId: id })])),
    )
    const plan = lockManyPlan(overview(rows), lists)
    expect(plan).not.toBeNull()
    const input = lockManyInputOf(plan as NonNullable<typeof plan>, REASON)
    expect(lockManyInput.safeParse(input).success).toBe(true)
  })
})
