import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SystemRoleKey, VendorRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { vendorFixture } from './vendor.fixture'
import { VendorsPage } from './vendors-page'
import type { VendorsSearch } from './vendors-search'

const route = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  list: vi.fn(),
  count: vi.fn(),
}))

vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('./vendors-route', () => ({
  vendorsRoute: { useSearch: () => route.search, useNavigate: () => route.navigate },
}))
vi.mock('./vendors-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./vendors-queries')>()),
  vendorsListQuery: (input: unknown) => ({
    queryKey: ['t-vendors-list', input],
    queryFn: () => route.list(input),
    retry: false,
  }),
  vendorsCountQuery: (registration?: string) => ({
    queryKey: ['t-vendors-count', registration ?? 'all'],
    queryFn: () => route.count(registration),
    retry: false,
  }),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({ children, params }: { children: ReactNode; params: { vendorId: string } }) => (
    <a href={`/vendors/${params.vendorId}`}>{children}</a>
  ),
}))
vi.mock('./vendor-sheets-lazy', () => ({
  preloadVendorSheet: () => {},
  LazyVendorSheet: ({ open }: { open: boolean }) =>
    open ? <div>Add vendor sheet is open</div> : null,
}))

holdNetwork()

/** What the page asked the router for first: its `search` updater and `replace` flag. */
const firstNavigation = () =>
  route.navigate.mock.calls[0]?.[0] as {
    search: (prev: Record<string, unknown>) => unknown
    replace?: boolean
  }

const row = (patch: Partial<VendorRow> = {}): VendorRow => {
  const { registrations: _r, can: _c, version: _v, ...base } = vendorFixture()
  return { ...base, phone: undefined, ...patch } as unknown as VendorRow
}
const page = (items: VendorRow[], total = items.length) => ({
  items,
  page: 1,
  pageSize: 25,
  total,
})

function renderPage(role: SystemRoleKey = 'project_manager', search: VendorsSearch = {}) {
  route.search = search
  return renderWithMe(<VendorsPage />, testMe(role))
}

beforeEach(() => {
  vi.clearAllMocks()
  route.navigate.mockResolvedValue(undefined)
  route.list.mockResolvedValue(page([row()]))
  route.count.mockImplementation(async (r?: string) =>
    r === 'expiring' ? 1 : r === 'expired' ? 2 : 6,
  )
})

describe('the vendors list', () => {
  it('shows the counts under the title, once all three are in', async () => {
    renderPage()
    expect(
      await screen.findByText(
        '6 vendors · 1 with a registration expiring in 30 days · 2 with one expired',
      ),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'BUA Distributors Ltd' })).toBeVisible()
  })

  it('offers Add vendor to those who can create, and opens the sheet in the address', async () => {
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Add vendor' }))
    expect(route.navigate).toHaveBeenCalled()
    const { search } = firstNavigation()
    expect(search({ q: 'x' })).toEqual({ q: 'x', sheet: 'new' })
  })

  it.each(['viewer', 'finance'] as const)(
    'has no Add vendor for %s, and no sheet from a typed link',
    async (role) => {
      renderPage(role, { sheet: 'new' })
      await screen.findByRole('link', { name: 'BUA Distributors Ltd' })
      expect(screen.queryByRole('button', { name: 'Add vendor' })).not.toBeInTheDocument()
      expect(screen.queryByText('Add vendor sheet is open')).not.toBeInTheDocument()
    },
  )

  it('opens the sheet from a typed link for someone who can add', async () => {
    renderPage('project_manager', { sheet: 'new' })
    expect(await screen.findByText('Add vendor sheet is open')).toBeVisible()
  })

  it('asks for each chip by itself, back to page 1', async () => {
    renderPage('project_manager', { role: 'vendor', page: 3 })
    const chip = await screen.findByRole('button', { name: 'Expired' })
    expect(screen.getByRole('button', { name: 'Vendors' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(chip)
    const { search, replace } = firstNavigation()
    expect(replace).toBe(true)
    expect(search({ role: 'vendor', page: 3, q: 'a' })).toEqual({
      q: 'a',
      role: undefined,
      registration: 'expired',
      archived: undefined,
      page: undefined,
    })
  })

  it('says no vendor matches, and Clear filters empties every filter', async () => {
    route.list.mockResolvedValue(page([]))
    renderPage('project_manager', { q: 'zzz', role: 'contractor' })
    expect(await screen.findByText('No vendors match these filters.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    const { search } = firstNavigation()
    expect(search({ q: 'zzz', role: 'contractor' })).toMatchObject({
      q: undefined,
      role: undefined,
      registration: undefined,
      archived: undefined,
    })
  })

  it('says there are no archived vendors, with a way back to all', async () => {
    route.list.mockResolvedValue(page([]))
    renderPage('project_manager', { archived: true })
    expect(await screen.findByText('No archived vendors.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Show all vendors' })).toBeVisible()
  })

  it('invites the first vendor when none exist, only to those who can add', async () => {
    route.list.mockResolvedValue(page([]))
    const { unmount } = renderPage()
    expect(
      await screen.findByText('No vendors yet. Add the suppliers and contractors you buy from.'),
    ).toBeVisible()
    expect(screen.getAllByRole('button', { name: 'Add vendor' }).length).toBeGreaterThan(1)
    unmount()
    renderPage('viewer')
    await screen.findByText('No vendors yet. Add the suppliers and contractors you buy from.')
    expect(screen.queryByRole('button', { name: 'Add vendor' })).not.toBeInTheDocument()
  })

  it('says it could not load, and Try again asks once more', async () => {
    route.list.mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR'))
    renderPage()
    expect(await screen.findByText(/Vendors couldn't load/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'BUA Distributors Ltd' })).toBeVisible()
    expect(route.list).toHaveBeenCalledTimes(2)
  })

  it('writes each registration state and the score in the row', async () => {
    route.list.mockResolvedValue(
      page([
        row({
          id: '0193a000-0000-7000-8000-000000000811',
          name: 'Ikeja Piling Services',
          registration: {
            id: '0193a000-0000-7000-8000-000000000911',
            body: 'coren',
            bodyOther: null,
            number: 'R.1',
            expiresOn: '2026-10-01',
            state: 'expired',
          },
          scorecard: {
            basedOn: 4,
            onTimePercent: '92.0',
            priceVsLibraryPercent: '3.0',
            acceptedPercent: '99.0',
          },
          openPos: { count: 2, total: '31400000.00' },
        }),
        row(),
      ]),
    )
    renderPage()
    await waitFor(() => expect(screen.getByText('Expired 1 Oct 2026')).toBeVisible())
    expect(screen.getByText('On time 92% · Price +3% · Accepted 99%')).toBeVisible()
    // Open POs shows from purchase orders (PR 5); a score without history is a dash, explained once.
    expect(screen.getAllByText(/2 · ₦31\.4m/).length).toBeGreaterThan(0)
    expect(screen.getByText('Not enough history')).toHaveClass('sr-only')
    expect(
      screen.getByText(
        'Scores show once a vendor has 3 purchase orders with deliveries on your projects.',
      ),
    ).toBeVisible()
    expect(screen.getByText('No registration')).toBeVisible()
  })

  it('goes back to page 1 when the page asked for is past the end, never saying none exist', async () => {
    route.list.mockResolvedValue({ items: [], page: 3, pageSize: 25, total: 6 })
    renderPage('project_manager', { page: 3 })
    await waitFor(() => expect(route.navigate).toHaveBeenCalled())
    const nav = firstNavigation()
    expect(nav.replace).toBe(true)
    expect(nav.search({ page: 3, q: 'bua' })).toEqual({ page: undefined, q: 'bua' })
    expect(screen.queryByText(/No vendors yet/)).not.toBeInTheDocument()
  })
})
