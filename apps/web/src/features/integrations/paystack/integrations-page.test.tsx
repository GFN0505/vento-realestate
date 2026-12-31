import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PaystackCompanyCard } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { IntegrationsPage } from './integrations-page'
import { cardFixture, connectionFixture, PARKVIEW, VG } from './paystack.fixture'

const route = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  read: vi.fn(),
}))
vi.mock('./integrations-route', () => ({
  integrationsRoute: { useSearch: () => route.search, useNavigate: () => route.navigate },
}))
vi.mock('./paystack-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./paystack-queries')>()),
  paystackCompaniesQuery: () => ({
    queryKey: ['p-cards'],
    queryFn: () => route.read(),
    retry: false,
  }),
}))
vi.mock('./sheets-lazy', () => ({
  preloadConnect: () => {},
  preloadSettlement: () => {},
  preloadAccounts: () => {},
  preloadSettlements: () => {},
  LazyConnect: ({ open, card }: { open: boolean; card: PaystackCompanyCard | null }) =>
    open ? <p>Connect sheet for {card?.entity.name}</p> : null,
  LazySettlement: () => null,
  LazyAccounts: ({ open }: { open: boolean }) => (open ? <p>Accounts panel open</p> : null),
  LazySettlements: ({ open, card }: { open: boolean; card: PaystackCompanyCard | null }) =>
    open ? <p>Settlements panel for {card?.entity.name}</p> : null,
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
}))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  route.search = {}
  route.navigate.mockResolvedValue(undefined)
})

const PARK = cardFixture({ entity: { id: PARKVIEW, name: 'Parkview Residences SPV Ltd' } })
const LIVE = cardFixture({ connection: connectionFixture() })
const page = (items: PaystackCompanyCard[]) => ({
  items,
  page: 1,
  pageSize: 50,
  total: items.length,
})
type Nav = { search: (prev: Record<string, unknown>) => Record<string, unknown> }
const lastSearch = () => (route.navigate.mock.calls.at(-1)?.[0] as Nav | undefined)?.search({})

function show(read: PaystackCompanyCard[] | Error) {
  if (read instanceof Error) route.read.mockRejectedValue(read)
  else route.read.mockResolvedValue(page(read))
  renderWithMe(<IntegrationsPage />, testMe('finance'))
}

describe('Integrations', () => {
  it('shows one Paystack card per company', async () => {
    show([LIVE, PARK])
    expect(await screen.findAllByRole('region', { name: 'Paystack' })).toHaveLength(2)
    expect(screen.getByText('Parkview Residences SPV Ltd')).toBeVisible()
  })

  it('says so when the member sees no company', async () => {
    show([])
    expect(
      await screen.findByText("You don't have access to any company's settings here."),
    ).toBeVisible()
  })

  it('offers Try again when the cards couldn’t load', async () => {
    show(new Error('offline'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Integrations couldn't load.")
    route.read.mockResolvedValue(page([LIVE]))
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Paystack' })).toBeVisible()
  })

  it('opens Connect Paystack in the address for the company', async () => {
    show([PARK])
    await userEvent.click(await screen.findByRole('button', { name: 'Connect Paystack' }))
    expect(lastSearch()).toMatchObject({ sheet: 'connect', company: PARKVIEW })
  })

  it('opens the sheet the address names, once the cards have loaded', async () => {
    route.search = { sheet: 'connect', company: PARKVIEW }
    show([LIVE, PARK])
    expect(await screen.findByText('Connect sheet for Parkview Residences SPV Ltd')).toBeVisible()
  })

  it('⌘K’s Connect Paystack picks the first company that can still connect', async () => {
    route.search = { sheet: 'connect' }
    show([LIVE, PARK])
    await waitFor(() => expect(route.navigate).toHaveBeenCalled())
    expect(lastSearch()).toMatchObject({ company: PARKVIEW })
  })

  it('says every company has Paystack when there’s none left to connect', async () => {
    route.search = { sheet: 'connect' }
    show([LIVE])
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith('Every company you can change already has Paystack.'),
    )
  })

  it('drops a panel for a company that isn’t connected', async () => {
    route.search = { panel: 'accounts', company: PARKVIEW }
    show([PARK])
    await waitFor(() => expect(route.navigate).toHaveBeenCalled())
    expect(screen.queryByText('Accounts panel open')).toBeNull()
  })

  it('opens the settlements panel the address names (the checklist’s link)', async () => {
    route.search = { panel: 'settlements', company: VG }
    show([LIVE, PARK])
    expect(await screen.findByText('Settlements panel for Victoria Gardens Dev. Ltd')).toBeVisible()
  })

  it('⌘K’s Paystack settlements opens on the first company with a connection', async () => {
    route.search = { panel: 'settlements' }
    show([PARK, LIVE])
    await waitFor(() => expect(route.navigate).toHaveBeenCalled())
    expect(lastSearch()).toMatchObject({ company: VG })
  })
})
