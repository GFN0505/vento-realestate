import { ORPCError } from '@orpc/client'
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseOverview } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { check, checklist, HELD, VG } from './close.fixture'
import { LockManySheet } from './lock-many-sheet'
import { LISTS, loaded, overview, ROWS, row } from './overview.fixture'
import type { RowList } from './use-overview-lists'

// Lock many's scope and consequences (Finance slice 6 PR 4 fix pass): the lead's span, what each
// company's lock means, nothing to lock, offline over an old refusal, a reason across months,
// and more companies than one call takes.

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

type Data = { overview: CloseOverview; lists: ReadonlyMap<string, RowList>; open: boolean }
let set: (next: Partial<Data>) => void = () => {}

function Harness(start: Data) {
  const [data, setData] = useState<Data>(start)
  set = (next) => setData((d) => ({ ...d, ...next }))
  return <LockManySheet {...data} onClose={() => {}} />
}

function sheet(start: Partial<Data> = {}) {
  renderWithMe(<Harness overview={overview()} lists={loaded()} open {...start} />, me)
  return (next: Partial<Data>) => act(() => set(next))
}

describe('Lock many, what it says it locks', () => {
  it('says "up to" the month-end when a company’s lock starts before the month', () => {
    sheet()
    expect(screen.getByRole('dialog', { name: 'Lock November 2026?' })).toHaveAccessibleDescription(
      'Nothing dated up to 30 Nov 2026 can be recorded in these companies after this. Reports still work.',
    )
  })

  it('says "in" the month when every company locks only the month', () => {
    sheet({
      overview: overview([ROWS.victoria]),
      lists: loaded({ [VG]: LISTS[VG] ?? checklist() }),
    })
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      'Nothing dated in November 2026 can be recorded in these companies after this. Reports still work.',
    )
  })

  it('shows under each company its open items, waiting journals and where late deliveries go', () => {
    const victoria = checklist({
      items: [check(), HELD],
      waiting: [
        {
          kind: 'post',
          on: '2026-11-28',
          description: 'Accrue November site security',
          requestId: '01900000-0000-7000-8000-00000000f001',
          draftId: null,
          entryId: null,
        },
      ],
    })
    sheet({ lists: loaded({ ...LISTS, [VG]: victoria }) })
    const list = screen.getByRole('list', { name: 'Companies to lock' })
    const [first] = within(list).getAllByRole('listitem')
    const company = first as HTMLElement
    expect(company).toHaveTextContent('Money held for AML review')
    expect(company).toHaveTextContent('₦14,000,000.00')
    expect(company).toHaveTextContent(
      "1 journal dated in November 2026 is waiting for approval. If it's approved after the lock, it expires.",
    )
    expect(
      within(company).getByRole('link', { name: 'Accrue November site security' }),
    ).toBeVisible()
    expect(company).toHaveTextContent('Deliveries saved for November 2026 post on 1 Dec 2026')
    expect(screen.getByText('Reopening needs approval, and is logged.')).toBeVisible()
  })
})

describe('Lock many with nothing to lock', () => {
  it('offers only Close, and says every company with books is locked', () => {
    sheet({ overview: overview([ROWS.lekki, ROWS.ikoyi]), lists: loaded({}) })
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      'Every company with books is locked through 30 Nov 2026.',
    )
    expect(screen.queryByRole('button', { name: /^Lock / })).toBeNull()
    // The footer's Close beside the frame's own: nothing else to press.
    const buttons = within(screen.getByRole('dialog')).getAllByRole('button')
    expect(buttons.map((b) => b.textContent?.trim() || b.getAttribute('aria-label'))).toEqual([
      'Close',
      'Close',
    ])
  })
})

describe('Lock many, an old answer and a new month', () => {
  it('says offline over a refusal from before', async () => {
    api.lockMany.mockRejectedValue(
      new ORPCError('TOO_MANY_REQUESTS', {
        status: 429,
        message: 'Too many tries. Wait a minute.',
      }),
    )
    sheet()
    await userEvent.type(screen.getByLabelText(/^Reason to lock/), REASON)
    await userEvent.click(screen.getByRole('button', { name: 'Lock November for 2 companies' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries.')
    act(() => void window.dispatchEvent(new Event('offline')))
    expect(screen.getByRole('alert')).toHaveTextContent("You're offline.")
    act(() => void window.dispatchEvent(new Event('online')))
  })

  it('drops a reason typed for another month', async () => {
    const swap = sheet()
    await userEvent.type(screen.getByLabelText(/^Reason to lock/), REASON)
    swap({ open: false })
    const december = { from: '2026-12-01', through: '2026-12-31', label: 'December 2026' }
    swap({
      overview: { through: '2026-12-31', label: 'December 2026', rows: [row({ next: december })] },
      lists: loaded({ [VG]: checklist({ span: december, items: [check(), HELD] }) }),
      open: true,
    })
    expect(screen.getByRole('dialog', { name: 'Lock December 2026?' })).toBeVisible()
    expect(screen.getByLabelText(/^Reason to lock/)).toHaveValue('')
  })
})

describe('Lock many, more than one call takes', () => {
  it('sends 50 at a time in turn and words the answer for them all', async () => {
    const ids = Array.from(
      { length: 51 },
      (_, i) => `01900000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    )
    const rows = ids.map((id, i) => row({ entityId: id, companyName: `Company ${i}` }))
    const lists = loaded(
      Object.fromEntries(ids.map((id) => [id, checklist({ entityId: id, items: [check()] })])),
    )
    api.lockMany.mockImplementation(async (input: { companies: { entityId: string }[] }) => ({
      results: input.companies.map((c) => ({
        entityId: c.entityId,
        companyName: c.entityId,
        outcome: 'locked',
        message: null,
      })),
      notice: 'partial',
    }))
    sheet({ overview: overview(rows), lists })
    await userEvent.click(screen.getByRole('button', { name: 'Lock November for 51 companies' }))
    expect(
      await screen.findByRole('heading', { name: 'November 2026 locked for 51 companies' }),
    ).toBeVisible()
    expect(api.lockMany).toHaveBeenCalledTimes(2)
    expect(api.lockMany.mock.calls[0]?.[0].companies).toHaveLength(50)
    expect(api.lockMany.mock.calls[1]?.[0].companies).toHaveLength(1)
  })
})
