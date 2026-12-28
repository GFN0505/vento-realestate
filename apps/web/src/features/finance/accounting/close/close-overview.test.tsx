import type { QueryClient } from '@tanstack/react-query'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseChecklist, CloseOverview as Overview } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { CloseOverview } from './close-overview'
import { closeChecklistQuery, closeOverviewQuery } from './close-queries'
import type { CloseSearch } from './close-search'
import { LISTS, overview, ROWS } from './overview.fixture'

const router = vi.hoisted(() => ({
  navigate: vi.fn((_: { search: (p: object) => object }) => Promise.resolve()),
}))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => router.navigate }),
  useRouter: () => ({ history: { location: { state: {} }, back: () => {} } }),
  Link: ({
    children,
    search,
    className,
  }: {
    children: ReactNode
    search?: unknown
    className?: string
  }) => (
    <a href="/" className={className} data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()
beforeEach(() => router.navigate.mockClear())

const features = [
  { key: 'finance.ledger', earlyAccess: true },
  { key: 'finance.close', earlyAccess: true },
] as const
const finance = testMe('finance', { features: [...features] })
const reader = testMe('viewer', { features: [...features] })

function open(
  o: Overview = overview(),
  lists: Record<string, CloseChecklist> = LISTS,
  me = finance,
  search: CloseSearch = {},
) {
  renderWithMe(<CloseOverview search={search} />, me, undefined, (qc: QueryClient) => {
    qc.setQueryData(closeOverviewQuery().queryKey, o)
    for (const r of o.rows) {
      const list = lists[r.entityId]
      if (r.next && list)
        qc.setQueryData(closeChecklistQuery(r.entityId, r.next.through).queryKey, list)
    }
  })
}

const card = (name: string) =>
  within(screen.getByRole('list', { name: 'Companies' }))
    .getByRole('link', { name })
    .closest('li') as HTMLElement

describe('Month locking, All companies', () => {
  it('heads the page with how many companies are locked through the month', () => {
    open()
    expect(screen.getByRole('heading', { level: 1, name: 'Month locking' })).toBeVisible()
    expect(screen.getByText('All companies')).toBeVisible()
    expect(screen.getByText('1 of 4 companies locked through 30 Nov 2026')).toBeVisible()
  })

  it('shows each company’s lock, its months with what’s open, or why it can’t lock', () => {
    open()
    const victoria = card('Victoria Gardens Dev. Ltd')
    expect(within(victoria).getByText('Locked through 31 Oct 2026')).toBeVisible()
    expect(within(victoria).getByText('November 2026')).toBeVisible()
    // The badge says what's open; no done count beside it.
    expect(within(victoria).getAllByText('1 open item')).not.toHaveLength(0)
    expect(within(victoria).queryByText(/done$/)).toBeNull()
    expect(
      within(card('Parkview Residences SPV Ltd')).getByText('Locks October–November 2026'),
    ).toBeVisible()
    const lekki = card('Lekki Pearl Estates Ltd')
    expect(within(lekki).getByText('Locked through 30 Nov 2026')).toBeVisible()
    expect(within(lekki).queryByText(/^Already/)).toBeNull()
    expect(within(card('Ikoyi Crest Ltd')).getByText("Its books haven't started.")).toBeVisible()
  })

  it('opens a company from its card', () => {
    open()
    const link = within(screen.getByRole('list', { name: 'Companies' })).getByRole('link', {
      name: 'Parkview Residences SPV Ltd',
    })
    // On the month the card is about, not the company's own default.
    expect(JSON.parse(link.dataset.search ?? '{}')).toEqual({
      entity: ROWS.parkview.entityId,
      through: '2026-11-30',
    })
    const ikoyi = within(screen.getByRole('list', { name: 'Companies' })).getByRole('link', {
      name: 'Ikoyi Crest Ltd',
    })
    expect(JSON.parse(ikoyi.dataset.search ?? '{}')).toEqual({ entity: ROWS.ikoyi.entityId })
  })

  it('puts what needs doing first: open items, ready, locked, not started', () => {
    open(overview([ROWS.ikoyi, ROWS.lekki, ROWS.parkview, ROWS.victoria]))
    const names = within(screen.getByRole('list', { name: 'Companies' }))
      .getAllByRole('link')
      .map((l) => l.textContent)
    expect(names).toEqual([
      'Victoria Gardens Dev. Ltd',
      'Parkview Residences SPV Ltd',
      'Lekki Pearl Estates Ltd',
      'Ikoyi Crest Ltd',
    ])
  })

  it('opens Lock many from the address once every list is in', async () => {
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Lock November' }))
    const call = router.navigate.mock.calls[0]?.[0]
    expect(call?.search({ entity: undefined })).toEqual({ entity: undefined, sheet: 'lock' })
  })

  it('keeps Lock off while a checklist loads', async () => {
    open(overview(), {})
    expect(screen.getByRole('button', { name: 'Lock November' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(within(card('Victoria Gardens Dev. Ltd')).getAllByText('Checking')).not.toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Lock November' }))
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('says why Lock is off when every company is locked through the month', () => {
    open(overview([ROWS.lekki]))
    const button = screen.getByRole('button', { name: 'Lock November' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription('Every company is locked through 30 Nov 2026.')
  })

  it('has no Lock for someone without Accounting edit', () => {
    open(overview(), LISTS, reader)
    expect(screen.queryByRole('button', { name: /^Lock / })).toBeNull()
  })

  it('says so when there are no companies, with no Lock and no count', async () => {
    open(overview([]))
    expect(await screen.findByText(/^You don't have access to any active company/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Lock / })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Companies' })).toBeNull()
  })
})
