import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { VendorDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { registrationFixture, vendorFixture } from './vendor.fixture'
import { VendorPage } from './vendor-page'
import type { VendorsSearch } from './vendors-search'

const route = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  get: vi.fn(),
}))

vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('./vendors-route', () => ({
  vendorsRoute: { useSearch: () => route.search, useNavigate: () => route.navigate },
}))
vi.mock('./vendors-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./vendors-queries')>()),
  vendorQuery: (id: string) => ({
    queryKey: ['t-vendor', id],
    queryFn: () => route.get(id),
    retry: false,
  }),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({ children }: { children: ReactNode }) => <a href="/vendors">{children}</a>,
}))
// Each sheet is a marker: what opens it is under test here, not what it contains.
vi.mock('./vendor-sheets-lazy', () => ({
  preloadVendorSheet: () => {},
  preloadRegistrationSheet: () => {},
  preloadVendorTaxSheet: () => {},
  LazyVendorTaxSheet: ({ open }: { open: boolean }) => (open ? <p>Tax sheet open</p> : null),
  LazyVendorSheet: ({ open }: { open: boolean }) => (open ? <p>Edit sheet open</p> : null),
  LazyRegistrationSheet: ({ open, renewId }: { open: boolean; renewId?: string }) =>
    open ? <p>Registration sheet open {renewId ?? 'new'}</p> : null,
  LazyRemoveRegistration: ({ registrationId }: { registrationId?: string }) =>
    registrationId ? <p>Remove dialog open {registrationId}</p> : null,
}))

holdNetwork()

/** What the page asked the router for first: its `search` updater and `replace` flag. */
const firstNavigation = () =>
  route.navigate.mock.calls[0]?.[0] as {
    search: (prev: Record<string, unknown>) => unknown
    replace?: boolean
  }

const expired = registrationFixture({ state: 'expired', expiresOn: '2026-10-01' })

function renderProfile(vendor: VendorDetail, search: VendorsSearch = {}) {
  route.get.mockResolvedValue(vendor)
  route.search = search
  return renderWithMe(<VendorPage vendorId={vendor.id} />, testMe('project_manager'))
}

beforeEach(() => {
  vi.clearAllMocks()
  route.navigate.mockResolvedValue(undefined)
})

describe('the vendor profile page', () => {
  it('gives a limited member the profile and certificates but no way to change anything', async () => {
    const vendor = vendorFixture({
      name: 'Lagos Roofing Co.',
      registration: expired,
      registrations: [expired],
      can: { edit: false, archive: false },
    })
    renderProfile(vendor, { sheet: 'edit' })
    expect(
      await screen.findByRole('heading', { name: 'Lagos Roofing Co.', level: 1 }),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'View COREN certificate' })).toBeVisible()
    for (const name of ['More actions', 'Add registration', 'Add renewed certificate']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: /^More for COREN/ })).toBeVisible()
    // A typed link to a sheet or the remove dialog opens nothing.
    expect(screen.queryByText('Edit sheet open')).not.toBeInTheDocument()
  })

  it('opens the edit sheet and the remove dialog only when the member can edit', async () => {
    const vendor = vendorFixture({ registrations: [registrationFixture()] })
    const { unmount } = renderProfile(vendor, { sheet: 'edit', remove: registrationFixture().id })
    expect(await screen.findByText('Edit sheet open')).toBeVisible()
    expect(screen.getByText(`Remove dialog open ${registrationFixture().id}`)).toBeVisible()
    unmount()
    renderProfile(
      { ...vendor, can: { edit: false, archive: false } },
      { remove: registrationFixture().id },
    )
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByText(/Remove dialog open/)).not.toBeInTheDocument()
  })

  it('puts Add renewed certificate in the address with the registration it renews', async () => {
    renderProfile(vendorFixture({ registration: expired, registrations: [expired] }))
    await userEvent.click(await screen.findByRole('button', { name: 'Add renewed certificate' }))
    const { search } = firstNavigation()
    expect(search).toEqual({ sheet: 'registration', renew: expired.id })
  })

  it('shows an archived vendor read-only, with Restore for those who can archive', async () => {
    const vendor = vendorFixture({
      archivedAt: '2026-11-30T10:00:00.000Z',
      registration: expired,
      registrations: [expired],
    })
    renderProfile(vendor, { sheet: 'edit' })
    expect(await screen.findByRole('button', { name: 'Restore vendor' })).toBeVisible()
    expect(screen.getByText('Archived')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add registration' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Registration expiry' })).not.toBeInTheDocument()
    expect(screen.queryByText('Edit sheet open')).not.toBeInTheDocument()
  })

  it('shows Restore to nobody who cannot archive', async () => {
    renderProfile(
      vendorFixture({
        archivedAt: '2026-11-30T10:00:00.000Z',
        can: { edit: true, archive: false },
      }),
    )
    await screen.findByText('Archived')
    expect(screen.queryByRole('button', { name: 'Restore vendor' })).not.toBeInTheDocument()
  })

  it('says a vendor in another organization is not found, with no retry', async () => {
    route.get.mockRejectedValue(new ORPCError('NOT_FOUND'))
    renderWithMe(<VendorPage vendorId="0193a000-0000-7000-8000-0000000000ff" />, testMe('owner'))
    expect(await screen.findByText('Vendor not found')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('says it could not load, and Try again loads it', async () => {
    route.get.mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR'))
    route.get.mockResolvedValue(vendorFixture())
    renderWithMe(<VendorPage vendorId={vendorFixture().id} />, testMe('owner'))
    expect(await screen.findByText("Vendor couldn't load")).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByRole('heading', { name: 'BUA Distributors Ltd', level: 1 }),
    ).toBeVisible()
  })

  it('says no purchase orders yet, shows only the details known, and offers Add details', async () => {
    renderProfile(vendorFixture({ email: null, address: null }))
    expect(
      await screen.findByText('No purchase orders to BUA Distributors Ltd on your projects yet.'),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '+234 803 000 4101' })).toHaveAttribute(
      'href',
      'tel:08030004101',
    )
    expect(screen.getByText('Registered: VAT is added to their POs')).toBeVisible()
    expect(screen.queryByText('Email')).not.toBeInTheDocument()
    expect(screen.queryByText('Address')).not.toBeInTheDocument()
    expect(screen.queryByText('Kind')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add details' })).toBeVisible()
  })

  it('counts open POs on the card and lists the recent ones', async () => {
    renderProfile(
      vendorFixture({
        openPos: { count: 2, total: '31400000.00' },
        recentPos: [
          {
            id: '0193a000-0000-7000-8000-000000000777',
            reference: 'PO-0007',
            project: { id: '0193a000-0000-7000-8000-000000000101', name: 'Victoria Gardens Ph 2' },
            entity: {
              id: '0193a000-0000-7000-8000-000000000201',
              name: 'Victoria Gardens Dev. Ltd',
            },
            vendor: { id: '0193a000-0000-7000-8000-000000000301', name: 'BUA Distributors Ltd' },
            status: 'draft',
            waiting: { requestId: '0193a000-0000-7000-8000-000000000401', waitingOn: 'Finance' },
            lastDecision: null,
            total: '21070000.00',
            firstLine: { description: 'Cement 42.5R', quantity: '2000.000', unit: 'bag' },
            lineCount: 1,
            received: null,
            poDate: '2026-11-25',
            deliverBy: '2026-12-05',
          },
        ],
      }),
    )
    expect(await screen.findByText('2 open · ₦31.4m')).toBeVisible()
    expect(screen.getByRole('link', { name: /PO-0007 · Victoria Gardens Ph 2/ })).toBeVisible()
    expect(screen.getByText('Waiting for approval')).toBeVisible()
  })
})
