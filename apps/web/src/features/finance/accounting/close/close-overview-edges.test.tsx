import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseOverview as Overview, OverviewRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { CloseOverview } from './close-overview'
import { closeOverviewQuery } from './close-queries'
import { LISTS, loaded, overview, PV, ROWS, row } from './overview.fixture'
import type { RowList } from './use-overview-lists'

const hooks = vi.hoisted(() => ({ lists: new Map<string, unknown>() }))
vi.mock('./use-overview-lists', () => ({ useOverviewLists: () => hooks.lists }))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => () => Promise.resolve() }),
  useRouter: () => ({ history: { location: { state: {} }, back: () => {} } }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()
beforeEach(() => {
  hooks.lists = loaded()
})

const me = testMe('finance', {
  features: [
    { key: 'finance.ledger', earlyAccess: true },
    { key: 'finance.close', earlyAccess: true },
  ],
})

function open(o: Overview = overview()) {
  renderWithMe(<CloseOverview search={{}} />, me, undefined, (qc) => {
    qc.setQueryData(closeOverviewQuery().queryKey, o)
  })
}

const card = (name: string) =>
  within(screen.getByRole('list', { name: 'Companies' }))
    .getByRole('link', { name })
    .closest('li') as HTMLElement

describe('All companies, a checklist that failed', () => {
  const retry = vi.fn()
  beforeEach(() => {
    const lists = loaded()
    lists.set(PV, { list: undefined, failed: true, retrying: false, retry } as RowList)
    hooks.lists = lists
  })

  it('says so on its card, with Try again for that company only', async () => {
    open()
    const parkview = card('Parkview Residences SPV Ltd')
    expect(within(parkview).getByText("· The checklist couldn't load.")).toBeVisible()
    await userEvent.click(
      screen.getByRole('button', { name: "Try again: Parkview Residences SPV Ltd's checklist" }),
    )
    expect(retry).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Lock November' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('doesn’t badge it as still being checked', () => {
    open()
    expect(within(card('Parkview Residences SPV Ltd')).queryAllByText('Checking')).toHaveLength(0)
  })
})

describe('All companies, every checklist failed', () => {
  it('badges each as not checked, and says why Lock is off', () => {
    const failed = { list: undefined, failed: true, retrying: false, retry: () => {} } as RowList
    hooks.lists = new Map([
      [ROWS.victoria.entityId, failed],
      [PV, failed],
    ])
    open()
    expect(
      within(card('Parkview Residences SPV Ltd')).getAllByText("Couldn't check"),
    ).not.toHaveLength(0)
    const button = screen.getByRole('button', { name: 'Lock November' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription(
      "The checklists couldn't load. Try again on each company.",
    )
  })
})

describe('All companies with no companies', () => {
  it('doesn’t claim every company is locked', async () => {
    open(overview([]))
    // Plan §7: no company in scope gets the shell's no-company card.
    expect(await screen.findByText(/^You don't have access to any active company/)).toBeVisible()
    expect(screen.queryByText(/^Every company is locked/)).toBeNull()
  })
})

describe('All companies, why a company can’t lock', () => {
  const blocked = (over: Partial<OverviewRow>) =>
    row({ companyName: 'Held Back Ltd', next: null, lockedThrough: null, ...over })

  it.each([
    [{ blocked: 'sent', state: 'sent' }, 'Waiting for approval', /opening balances are waiting/],
    [{ blocked: 'posting' }, 'Posting', /Still posting records/],
    [{ blocked: 'stopped' }, 'Posting stopped', /Fix it in Books settings/],
    [{ blocked: 'nothing_ended' }, 'Nothing to lock', /books start after November 2026/],
    [
      {
        blocked: 'reopen_waiting',
        reopenWaiting: { requestId: PV, from: '2026-10-01', by: 'Tunde' },
      },
      'Reopen waiting',
      /Reopening from October 2026 is waiting for approval/,
    ],
  ] as const)('badges and explains %o', (over, badge, why) => {
    hooks.lists = loaded({})
    open(overview([blocked(over as Partial<OverviewRow>)]))
    const li = card('Held Back Ltd')
    expect(within(li).getAllByText(badge)).not.toHaveLength(0)
    expect(within(li).getByText(why)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Lock November' })).toHaveAccessibleDescription(
      'No company can be locked now.',
    )
  })

  it('counts only companies locked through the month in the header', () => {
    hooks.lists = loaded(LISTS)
    open(overview([ROWS.lekki, ROWS.ikoyi]))
    expect(screen.getByText('1 of 2 companies locked through 30 Nov 2026')).toBeVisible()
  })
})
