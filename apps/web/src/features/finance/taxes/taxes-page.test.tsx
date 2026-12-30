import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { TaxesMonth } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import {
  monthFixture,
  ogunPeriod,
  PARKVIEW,
  periodFixture,
  REMITTANCE,
  remittanceFixture,
  remittedPeriod,
  VG,
} from './taxes.fixture'
import { TaxesPage } from './taxes-page'

const route = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  read: vi.fn(),
  exported: vi.fn(),
}))
// The address as a store: a test can move it under a mounted page (⌘K from another month).
const listeners = new Set<() => void>()
const setSearch = (next: Record<string, unknown>) => {
  route.search = next
  for (const l of listeners) l()
}
vi.mock('./taxes-route', async () => {
  const { useSyncExternalStore } = await import('react')
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }
  return {
    taxesRoute: {
      useSearch: () => useSyncExternalStore(subscribe, () => route.search),
      useNavigate: () => route.navigate,
    },
  }
})
vi.mock('./taxes-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./taxes-queries')>()),
  taxesMonthQuery: (deps: { month?: string }) => ({
    queryKey: ['t-month', deps.month ?? 'now'],
    queryFn: () => route.read(deps),
    retry: false,
  }),
}))
vi.mock('./use-schedule-export', () => ({
  useScheduleExport: () => ({ isPending: false, mutate: route.exported }),
}))
vi.mock('./remit-lazy', () => ({
  preloadRemit: () => {},
  LazyRemit: ({
    open,
    periodKey,
  }: {
    open: boolean
    periodKey: { state: string | null } | null
  }) => (open ? <p>Remit sheet for {periodKey?.state ?? 'NRS'}</p> : null),
}))
vi.mock('./reverse-remittance-lazy', () => ({
  LazyReverseRemittance: ({ open }: { open: boolean }) => (open ? <p>Reverse sheet open</p> : null),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({
    children,
    className,
    search,
  }: {
    children: ReactNode
    className?: string
    search?: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>)
  }) => {
    const s = typeof search === 'function' ? search({}) : search
    return (
      <a href="/x" data-search={JSON.stringify(s ?? {})} className={className}>
        {children}
      </a>
    )
  },
}))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  route.search = {}
  route.navigate.mockResolvedValue(undefined)
})

const FINANCE = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.tax', earlyAccess: false },
  ],
})

function renderPage(month: TaxesMonth | Error = monthFixture(), me = FINANCE) {
  if (month instanceof Error) route.read.mockRejectedValue(month)
  else route.read.mockResolvedValue(month)
  return renderWithMe(<TaxesPage />, me)
}

const card = (name: string) => screen.getByRole('region', { name })
type Nav = { search: (prev: Record<string, unknown>) => Record<string, unknown>; replace?: boolean }
/** Every address the page moved to, as the router would build it from `prev`. */
const moves = (prev: Record<string, unknown> = { entity: VG }) =>
  route.navigate.mock.calls.map(([n]) => (n as Nav).search(prev))
/** The last move that wasn't pinning the month. */
const lastSearch = () => {
  const all = moves()
  return (
    all.filter((s) => Object.keys(s).some((k) => k !== 'entity' && k !== 'month')).at(-1) ??
    all.at(-1) ??
    {}
  )
}

describe('Taxes', () => {
  it('shows each tax office’s WHT for the month with its due date', async () => {
    renderPage()
    expect(await screen.findByRole('region', { name: 'WHT to NRS' })).toBeVisible()
    const nrs = card('WHT to NRS')
    expect(nrs).toHaveTextContent('₦892,000.00')
    expect(nrs).toHaveTextContent('2 payments · 2 vendors')
    expect(nrs).toHaveTextContent('Due 21 Jan 2027')
    expect(card('WHT to Ogun State IRS')).toHaveTextContent('₦40,000.00')
    expect(screen.getByText('December 2026')).toBeVisible()
  })

  it('Record remittance opens the sheet for that tax office in the address', async () => {
    renderPage()
    await screen.findByRole('region', { name: 'WHT to NRS' })
    await userEvent.click(
      within(card('WHT to NRS')).getByRole('button', { name: 'Record remittance' }),
    )
    expect(lastSearch()).toMatchObject({ sheet: 'remit', period: `${VG}~nrs` })
  })

  it('opens the sheet the address names', async () => {
    route.search = { sheet: 'remit', period: `${VG}~Ogun` }
    renderPage()
    expect(await screen.findByText('Remit sheet for Ogun')).toBeVisible()
  })

  it('from ⌘K, with no tax office named, opens on the first one with WHT left', async () => {
    route.search = { sheet: 'remit' }
    renderPage()
    await waitFor(() => expect(route.navigate).toHaveBeenCalled())
    expect(lastSearch()).toMatchObject({ sheet: 'remit', period: `${VG}~nrs` })
  })

  it('from ⌘K with nothing left to remit, says so and closes', async () => {
    route.search = { sheet: 'remit' }
    const month = monthFixture()
    renderPage({
      ...month,
      companies: month.companies.map((c) => ({ ...c, periods: [remittedPeriod()] })),
    })
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Nothing is left to remit this month.'))
    expect(moves()).toContainEqual(expect.objectContaining({ sheet: undefined, period: undefined }))
  })

  it('writes the month it opened on into the address, so a refetch stays on it', async () => {
    renderPage()
    await screen.findByRole('region', { name: 'WHT to NRS' })
    await waitFor(() => expect(route.navigate).toHaveBeenCalled())
    const [pin] = route.navigate.mock.calls.map(([n]) => n as Nav)
    expect(pin?.replace).toBe(true)
    expect(pin?.search({ entity: VG })).toEqual({ entity: VG, month: '2026-12' })
  })

  it('with the month in the address, doesn’t move', async () => {
    route.search = { month: '2026-12' }
    renderPage()
    await screen.findByRole('region', { name: 'WHT to NRS' })
    expect(route.navigate).not.toHaveBeenCalled()
  })

  it('from ⌘K on another month, waits for the month it lands on before choosing', async () => {
    // On November, ⌘K drops the month: November shows until December's answer is in.
    route.search = { month: '2026-11' }
    // November is all remitted: deciding on it would say there's nothing to remit.
    const [vg] = monthFixture().companies
    const november = monthFixture({
      month: '2026-11',
      label: 'November 2026',
      companies: [{ ...vg, periods: [remittedPeriod()] } as TaxesMonth['companies'][number]],
    })
    route.read.mockImplementation((deps: { month?: string }) =>
      deps.month === '2026-11'
        ? Promise.resolve(november)
        : new Promise((resolve) => setTimeout(() => resolve(monthFixture()), 50)),
    )
    renderWithMe(<TaxesPage />, FINANCE)
    await screen.findByText('November 2026')
    act(() => setSearch({ sheet: 'remit' }))
    // Nothing chosen on November's cards while December loads.
    expect(route.navigate).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(moves()).toContainEqual(
        expect.objectContaining({ sheet: 'remit', period: `${VG}~nrs` }),
      ),
    )
    expect(toast).not.toHaveBeenCalled()
  })

  it('overdue reads rose with how late', async () => {
    renderPage(
      monthFixture({
        companies: [
          {
            ...monthFixture().companies[0],
            periods: [periodFixture({ state: 'overdue', daysLate: 8, dueWords: '8 days overdue' })],
          } as TaxesMonth['companies'][number],
        ],
      }),
    )
    expect(await screen.findByText('8 days overdue')).toBeVisible()
  })

  it('part remitted: what is left and why, with the remittance under it', async () => {
    renderPage(
      monthFixture({
        companies: [
          {
            ...monthFixture().companies[0],
            periods: [remittedPeriod({ left: '40000.00', leftCount: 1, state: 'due' })],
          } as TaxesMonth['companies'][number],
        ],
      }),
    )
    expect(await screen.findByText('1 of 2 payments left to remit')).toBeVisible()
    expect(screen.getByText('1 payment recorded after the remittance of 15 Jan 2027')).toBeVisible()
    expect(within(card('WHT to NRS')).getByRole('list', { name: 'Remittances' })).toBeVisible()
  })

  it('remitted late says so', async () => {
    renderPage(
      monthFixture({
        companies: [
          {
            ...monthFixture().companies[0],
            periods: [remittedPeriod({ state: 'remitted_late', dueWords: 'Remitted 3 days late' })],
          } as TaxesMonth['companies'][number],
        ],
      }),
    )
    expect(await screen.findByText('Remitted 3 days late')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Record remittance' })).toBeNull()
  })

  it('says when a due-date rule isn’t confirmed yet', async () => {
    renderPage(monthFixture({ verified: false }))
    expect(
      await screen.findByText('Due dates aren’t confirmed by an accountant yet.'),
    ).toBeVisible()
  })

  it('links the earlier months still to remit, overdue ones said', async () => {
    renderPage(
      monthFixture({
        companies: [
          {
            ...monthFixture().companies[0],
            earlier: [
              { month: '2026-11', label: 'November 2026', leftNgn: '300000.00', overdue: true },
            ],
          } as TaxesMonth['companies'][number],
        ],
      }),
    )
    const chip = await screen.findByRole('link', { name: 'November 2026 · ₦300,000.00 · overdue' })
    expect(JSON.parse(chip.getAttribute('data-search') ?? '{}')).toMatchObject({ month: '2026-11' })
  })

  it('a month with no WHT says so', async () => {
    renderPage(
      monthFixture({
        companies: [
          { ...monthFixture().companies[0], periods: [] } as TaxesMonth['companies'][number],
        ],
      }),
    )
    expect(await screen.findByText('No WHT kept back in December 2026.')).toBeVisible()
  })

  it('names each company under All companies', async () => {
    const [vg] = monthFixture().companies
    renderPage(
      monthFixture({
        companies: [
          vg as TaxesMonth['companies'][number],
          {
            ...(vg as TaxesMonth['companies'][number]),
            entityId: PARKVIEW,
            name: 'Parkview Homes Ltd',
            periods: [
              ogunPeriod({
                key: { entityId: PARKVIEW, month: '2026-12', authority: 'state', state: 'Ogun' },
              }),
            ],
          },
        ],
      }),
    )
    expect(await screen.findByRole('heading', { name: 'Parkview Homes Ltd' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Victoria Gardens Dev. Ltd' })).toBeVisible()
  })

  it('with no companies to show, says so', async () => {
    renderPage(monthFixture({ companies: [] }))
    expect(await screen.findByText(/No company’s WHT to show yet/)).toBeVisible()
  })

  it('a failed read keeps the page and offers Try again', async () => {
    renderPage(new Error('offline'))
    expect(await screen.findByRole('button', { name: /Try again/ })).toBeVisible()
  })

  it('exports the schedule from ⋯', async () => {
    renderPage()
    await screen.findByRole('region', { name: 'WHT to NRS' })
    await userEvent.click(screen.getByRole('button', { name: 'More actions for WHT to NRS' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Export schedule' }))
    expect(route.exported).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: VG, month: '2026-12' }),
    )
  })

  it('a reverse address for a remittance that can’t be reversed drops the sheet', async () => {
    route.search = { sheet: 'reverse', remittance: REMITTANCE }
    renderPage(
      monthFixture({
        companies: [
          {
            ...monthFixture().companies[0],
            periods: [
              remittedPeriod({
                remittances: [
                  remittanceFixture({
                    reversal: {
                      state: 'waiting',
                      reason: 'x',
                      by: 'Aisha Bello',
                      on: '2027-01-18',
                      entry: null,
                      requestId: null,
                    },
                  }),
                ],
              }),
            ],
          } as TaxesMonth['companies'][number],
        ],
      }),
    )
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        'A reversal of this remittance is already waiting for approval.',
      ),
    )
    expect(moves()).toContainEqual(
      expect.objectContaining({ sheet: undefined, remittance: undefined }),
    )
    expect(screen.queryByText('Reverse sheet open')).toBeNull()
  })

  it('a reverse address for a live remittance opens the sheet', async () => {
    route.search = { sheet: 'reverse', remittance: REMITTANCE }
    renderPage(
      monthFixture({
        companies: [
          {
            ...monthFixture().companies[0],
            periods: [remittedPeriod()],
          } as TaxesMonth['companies'][number],
        ],
      }),
    )
    expect(await screen.findByText('Reverse sheet open')).toBeVisible()
  })

  it('where the server says it can’t be remitted, no Record remittance', async () => {
    const off = { remit: false, export: true, email: false, reverse: false }
    const [vg] = monthFixture().companies
    renderPage(
      monthFixture({
        companies: [
          { ...vg, periods: [periodFixture({ can: off })] } as TaxesMonth['companies'][number],
        ],
      }),
    )
    await screen.findByRole('region', { name: 'WHT to NRS' })
    expect(screen.queryByRole('button', { name: 'Record remittance' })).toBeNull()
  })

  it('without Finance create, an address for the sheet doesn’t open it', async () => {
    route.search = { sheet: 'remit', period: `${VG}~nrs` }
    renderPage(monthFixture(), testMe('viewer', { features: FINANCE.features }))
    await screen.findByRole('region', { name: 'WHT to NRS' })
    expect(screen.queryByText(/Remit sheet for/)).toBeNull()
  })
})
