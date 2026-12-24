import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PoRow, SystemRoleKey } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { PosListPage } from './pos-list-page'
import { pid, poFixture } from './procurement.fixture'

const TODAY = '2026-12-05'

const route = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  list: vi.fn(),
  entity: null as { id: string; name: string } | null,
  selectEntity: vi.fn(),
  count: vi.fn(),
  projects: [] as { id: string; name: string }[],
}))

vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
// A fixed Lagos day: nothing here depends on the time the tests run.
vi.mock('@vento/ui/lib/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vento/ui/lib/format')>()),
  todayInLagos: () => TODAY,
}))
vi.mock('./pos-list-route', () => ({
  posListRoute: { useSearch: () => route.search, useNavigate: () => route.navigate },
}))
vi.mock('@/features/entity/use-current-entity', () => ({
  useCurrentEntity: () => ({ entity: route.entity, locked: false, select: route.selectEntity }),
}))
vi.mock('@/features/projects/filter/use-current-project', () => ({
  useCurrentProject: () => ({ options: route.projects, status: 'success' }),
}))
vi.mock('./procurement-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./procurement-queries')>()),
  posListQuery: (input: unknown) => ({
    queryKey: ['t-pos-list', input],
    queryFn: () => route.list(input),
    retry: false,
  }),
  posCountQuery: (scope: unknown, late = false) => ({
    queryKey: ['t-pos-count', scope, late],
    queryFn: () => route.count(late),
    retry: false,
  }),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    params,
    search,
    className,
    'aria-label': label,
  }: {
    children: ReactNode
    params?: { poId: string }
    search?: { from?: string }
    className?: string
    'aria-label'?: string
  }) => (
    <a
      href={`/purchase-orders/${params?.poId ?? ''}${search?.from ? `?from=${search.from}` : ''}`}
      className={className}
      aria-label={label}
    >
      {children}
    </a>
  ),
}))

holdNetwork()

const row = (patch: Partial<PoRow> = {}): PoRow => {
  const { lines: _l, subtotal: _s, vat: _v, can: _c, ...rest } = poFixture()
  return { ...rest, ...patch } as unknown as PoRow
}
const page = (items: PoRow[], total = items.length) => ({ items, page: 1, pageSize: 25, total })

/** The page's first navigation: its `search` updater and `replace` flag. */
const firstNavigation = () =>
  route.navigate.mock.calls[0]?.[0] as {
    search: (prev: Record<string, unknown>) => unknown
    replace?: boolean
  }

function renderPage(role: SystemRoleKey = 'project_manager', search = {}) {
  route.search = search
  return renderWithMe(<PosListPage />, testMe(role))
}

beforeEach(() => {
  vi.clearAllMocks()
  route.entity = null
  route.projects = [
    { id: pid(1), name: 'Victoria Gardens Phase 2' },
    { id: pid(4), name: 'Parkview Residences' },
  ]
  route.navigate.mockResolvedValue(undefined)
  route.list.mockResolvedValue(page([row()]))
  route.count.mockImplementation(async (late: boolean) => (late ? 3 : 7))
})

describe('the Purchase orders page', () => {
  it('lists POs across projects with the count, project, order, total and status', async () => {
    route.list.mockResolvedValue(
      page([
        row({
          status: 'partially_received',
          lineCount: 3,
          received: { accepted: '1200.000', of: '2000.000', unit: 'bag' },
        }),
      ]),
    )
    renderPage()
    const link = await screen.findByRole('link', { name: 'PO-0007, BUA Distributors Ltd' })
    // From the list: the PO's back link returns here.
    expect(link).toHaveAttribute('href', `/purchase-orders/${pid(700)}?from=list`)
    const tr = link.closest('tr') as HTMLElement
    expect(within(tr).getByText('Victoria Gardens Phase 2')).toBeVisible()
    expect(within(tr).getByText('BUA Distributors Ltd')).toBeVisible()
    expect(within(tr).getByText('2,000 bag cement 42.5R + 2 more')).toBeVisible()
    expect(within(tr).getByText('₦21,070,000')).toBeVisible()
    // Its own column from 1280 px, under the total below that.
    for (const due of within(tr).getAllByText('Due today')) {
      expect(due).toHaveClass('text-status-amber-fg')
    }
    expect(within(tr).getByText('1,200 of 2,000 bags')).toBeVisible()
    expect(within(tr).getByText('Partly received')).toBeVisible()
    expect(await screen.findByText('7 purchase orders · 3 late')).toBeVisible()
  })

  it('asks the server for every project, the chip, search and page from the address', async () => {
    renderPage('project_manager', { status: 'open', q: 'bua', page: 2 })
    await screen.findByRole('link', { name: 'PO-0007, BUA Distributors Ltd' })
    expect(route.list).toHaveBeenCalledWith({
      projectId: undefined,
      entityId: undefined,
      status: 'open',
      search: 'bua',
      page: 2,
      pageSize: 25,
    })
  })

  it('drops the project under each number once the top bar has one project', async () => {
    renderPage('project_manager', { project: pid(1) })
    await screen.findByRole('link', { name: 'PO-0007, BUA Distributors Ltd' })
    expect(route.list).toHaveBeenCalledWith(expect.objectContaining({ projectId: pid(1) }))
    expect(screen.getByRole('columnheader', { name: 'PO' })).toBeVisible()
    expect(screen.queryByRole('columnheader', { name: 'PO · Project' })).not.toBeInTheDocument()
    expect(screen.queryByText('Victoria Gardens Phase 2')).not.toBeInTheDocument()
  })

  it('puts a chip in the address, back to page 1, replacing the entry', async () => {
    renderPage('project_manager', { page: 3 })
    await userEvent.click(await screen.findByRole('button', { name: 'Received' }))
    const { search, replace } = firstNavigation()
    expect(replace).toBe(true)
    expect(search({ page: 3, q: 'bua', project: pid(1) })).toEqual({
      page: undefined,
      q: 'bua',
      project: pid(1),
      status: 'received',
    })
  })

  it('clears the chip with All', async () => {
    renderPage('project_manager', { status: 'closed' })
    await userEvent.click(await screen.findByRole('button', { name: 'All' }))
    expect(firstNavigation().search({ status: 'closed' })).toEqual({
      status: undefined,
      page: undefined,
    })
  })

  it('puts the search in the address after typing stops', async () => {
    renderPage()
    await userEvent.type(
      await screen.findByRole('searchbox', { name: 'Search by PO number or vendor' }),
      'PO-7',
    )
    await vi.waitFor(() => expect(route.navigate).toHaveBeenCalled())
    expect(firstNavigation().search({ page: 2 })).toEqual({ q: 'PO-7', page: undefined })
  })

  it('offers New purchase order to those who draft, and not to viewers or Finance', async () => {
    const { unmount } = renderPage()
    expect(await screen.findByRole('link', { name: 'New purchase order' })).toHaveAttribute(
      'href',
      '/purchase-orders/new?from=list',
    )
    unmount()
    for (const role of ['viewer', 'finance'] as const) {
      const view = renderPage(role)
      await screen.findByRole('link', { name: 'PO-0007, BUA Distributors Ltd' })
      expect(screen.queryByRole('link', { name: 'New purchase order' })).not.toBeInTheDocument()
      view.unmount()
    }
  })

  it('says none match the filters, and Clear filters drops the chip and search only', async () => {
    route.list.mockResolvedValue(page([]))
    renderPage('project_manager', { status: 'open', q: 'zzz' })
    expect(await screen.findByText('No purchase orders match these filters.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(firstNavigation().search({ status: 'open', q: 'zzz', project: pid(1) })).toEqual({
      status: undefined,
      q: undefined,
      page: undefined,
      project: pid(1),
    })
  })

  it('invites the first PO when there are none, only to those who draft', async () => {
    route.list.mockResolvedValue(page([]))
    const { unmount } = renderPage()
    expect(await screen.findByText(/^No purchase orders yet\. A purchase order/)).toBeVisible()
    // The empty state's button is the one primary: the header has none.
    expect(screen.getAllByRole('link', { name: 'New purchase order' })).toHaveLength(1)
    unmount()
    renderPage('viewer')
    expect(await screen.findByText(/once your team raises them/)).toBeVisible()
    expect(screen.queryByRole('link', { name: 'New purchase order' })).not.toBeInTheDocument()
  })

  it('says the project has none yet when one project is picked', async () => {
    route.list.mockResolvedValue(page([]))
    renderPage('project_manager', { project: pid(1) })
    expect(await screen.findByText('No purchase orders on this project yet.')).toBeVisible()
  })

  it('says it could not load, and Try again asks once more', async () => {
    route.list.mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR'))
    renderPage()
    expect(await screen.findByText(/Purchase orders couldn't load/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'PO-0007, BUA Distributors Ltd' })).toBeVisible()
    expect(route.list).toHaveBeenCalledTimes(2)
  })

  it('names the company picked in the top bar, with a way back to all', async () => {
    route.entity = { id: pid(2), name: 'Victoria Gardens Dev. Ltd' }
    renderPage('project_manager', { entity: pid(2) })
    expect(await screen.findByText('Victoria Gardens Dev. Ltd')).toBeVisible()
    expect(route.list).toHaveBeenCalledWith(expect.objectContaining({ entityId: pid(2) }))
    await userEvent.click(screen.getByRole('button', { name: 'Show all companies' }))
    expect(route.selectEntity).toHaveBeenCalledWith(null)
  })

  it('goes back to page 1 when the page asked for is past the end', async () => {
    route.list.mockResolvedValue({ items: [], page: 4, pageSize: 25, total: 6 })
    renderPage('project_manager', { page: 4 })
    await vi.waitFor(() => expect(route.navigate).toHaveBeenCalled())
    expect(firstNavigation().search({ page: 4, q: 'a' })).toEqual({ page: undefined, q: 'a' })
    expect(screen.queryByText(/No purchase orders yet/)).not.toBeInTheDocument()
  })
})

describe('the Purchase orders page, review fixes', () => {
  it('leaves the project off each row for someone with one project', async () => {
    route.projects = [{ id: pid(1), name: 'Victoria Gardens Phase 2' }]
    renderPage()
    await screen.findByRole('link', { name: 'PO-0007, BUA Distributors Ltd' })
    expect(screen.queryByText('Victoria Gardens Phase 2')).not.toBeInTheDocument()
  })

  it('says how many are late, and nothing under the title when there are none at all', async () => {
    route.count.mockImplementation(async (late: boolean) => (late ? 0 : 7))
    const { unmount } = renderPage()
    expect(await screen.findByText('7 purchase orders')).toBeVisible()
    unmount()
    route.count.mockResolvedValue(0)
    route.list.mockResolvedValue(page([]))
    renderPage()
    await screen.findByText(/^No purchase orders yet/)
    expect(screen.queryByText(/0 purchase orders/)).not.toBeInTheDocument()
  })

  it('shows no endless placeholder under the title when nothing loads', async () => {
    route.list.mockRejectedValue(new ORPCError('INTERNAL_SERVER_ERROR'))
    route.count.mockRejectedValue(new ORPCError('INTERNAL_SERVER_ERROR'))
    const { container } = renderPage()
    await screen.findByText(/Purchase orders couldn't load/)
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull()
  })

  it('writes a late date and how late on two lines, and no date once received', async () => {
    route.list.mockResolvedValue(
      page([
        row({ status: 'approved', deliverBy: '2026-11-25' }),
        row({ id: pid(701), reference: 'PO-0008', status: 'received' }),
      ]),
    )
    renderPage()
    const late = (
      await screen.findByRole('link', { name: 'PO-0007, BUA Distributors Ltd' })
    ).closest('tr') as HTMLElement
    expect(within(late).getAllByText('10 days late')[0]).toHaveClass('text-status-rose-fg')
    const done = screen.getByRole('link', { name: 'PO-0008, BUA Distributors Ltd' }).closest('tr')
    expect(within(done as HTMLElement).queryByText(/Dec/)).not.toBeInTheDocument()
  })
})
