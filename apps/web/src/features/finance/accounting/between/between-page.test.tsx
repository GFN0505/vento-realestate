import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Between } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { COMPANIES, VICTORIA } from '../chart/chart.fixture'
import { BetweenPage } from './between-page'
import { betweenQuery } from './between-queries'
import { betweenInputOf } from './between-search'

const router = vi.hoisted(() => ({
  search: {} as Record<string, string>,
  navigate: vi.fn((_: { search: (p: object) => object }) => Promise.resolve()),
}))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({
    useSearch: () => router.search,
    useNavigate: () => router.navigate,
  }),
  useSearch: () => router.search.entity,
  useNavigate: () => router.navigate,
  Link: ({
    children,
    search,
    'aria-label': label,
  }: {
    children: ReactNode
    search?: unknown
    'aria-label'?: string
  }) => (
    <a href="/" data-search={JSON.stringify(search)} aria-label={label}>
      {children}
    </a>
  ),
}))
/** The page's read, answered by the test (the figures are seeded unless a test asks). */
const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('./between-queries', async (importOriginal) => {
  const real = await importOriginal<typeof import('./between-queries')>()
  return {
    ...real,
    betweenQuery: (input: { asAt: string; entityId?: string }) => ({
      queryKey: ['between-test', input],
      queryFn: () => api.get(input) as Promise<Between>,
      staleTime: 30_000,
      retry: false,
    }),
  }
})
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2028-03-02T09:00:00+01:00') })
  router.search = {}
  router.navigate.mockClear()
  api.get.mockReset().mockReturnValue(new Promise(() => {}))
})
afterEach(() => {
  vi.useRealTimers()
})

const me = testMe('finance', {
  features: [
    { key: 'finance.ledger', earlyAccess: true },
    { key: 'finance.intercompany', earlyAccess: true },
  ],
})
const victoria = COMPANIES.find((c) => c.id === VICTORIA) ?? COMPANIES[0]
const other = COMPANIES.find((c) => c.id !== VICTORIA)
if (!victoria || !other) throw new Error('the fixture needs two companies')

const data = (over: Partial<Between> = {}): Between => ({
  asAt: '2028-03-02',
  pairs: [],
  untagged: [],
  hiddenPairs: 0,
  notStarted: [],
  ...over,
})
const FROM = '01900000-0000-7000-8000-000000001710'
const TO = '01900000-0000-7000-8000-000000002510'
const accounts = { receivableId: FROM, payableId: TO }
const pair: Between['pairs'][number] = {
  a: { id: victoria.id, name: victoria.name, started: true, net: '570000000.00', accounts },
  b: { id: other.id, name: other.name, started: true, net: '-567500000.00', accounts },
  state: 'differs',
  difference: '2500000.00',
}
const noAccounts = { receivableId: null, payableId: null }

function open(seeded?: Between) {
  renderWithMe(<BetweenPage />, me, undefined, (qc) => {
    qc.setQueryData(entitiesQuery().queryKey, {
      items: COMPANIES.map((c) => ({ ...c, status: 'active', type: 'spv' })),
      page: 1,
      pageSize: 100,
      total: COMPANIES.length,
    } as never)
    if (seeded)
      qc.setQueryData(
        betweenQuery(betweenInputOf(router.search)).queryKey as readonly unknown[],
        seeded,
      )
  })
}

const EMPTY = /^Nothing owed between companies yet\./

describe('Between companies page', () => {
  it('shows its skeleton, not "nothing owed", while loading', () => {
    open()
    expect(screen.getByRole('heading', { level: 1, name: 'Between companies' })).toBeVisible()
    expect(screen.queryByText(EMPTY)).toBeNull()
    expect(screen.queryByRole('list', { name: 'Pairs of companies' })).toBeNull()
  })

  it('says it could not load, and Try again brings the figures', async () => {
    api.get.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(data())
    open()
    expect(await screen.findByText(/^Between companies couldn't load\./)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(EMPTY)).toBeVisible()
    expect(api.get).toHaveBeenLastCalledWith({ asAt: '2028-03-02' })
  })

  it('says each side, the gap, and links each to its own ledger up to a leap day', () => {
    router.search = { asAt: '2028-02-29' }
    open(data({ asAt: '2028-02-29', pairs: [pair] }))
    expect(screen.getByText('Differs by ₦2,500,000.00')).toBeVisible()
    expect(screen.getByText(`${victoria.name} and ${other.name}`)).toBeVisible()
    // The figure is the link; its name says the whole side.
    const [a, b] = screen.getAllByRole('link')
    expect(a).toHaveTextContent('₦570,000,000.00')
    expect(a).toHaveAccessibleName(`${victoria.name}: due from ${other.name} ₦570,000,000.00`)
    expect(JSON.parse(a?.dataset.search ?? '{}')).toEqual({
      entity: victoria.id,
      account: FROM,
      from: '2028-02-01',
      to: '2028-02-29',
    })
    expect(b).toHaveAccessibleName(`${other.name}: due to ${victoria.name} ₦567,500,000.00`)
    expect(JSON.parse(b?.dataset.search ?? '{}')).toMatchObject({ entity: other.id, account: TO })
  })

  it('keeps the figures, unlinked, when the chart has no intercompany account', () => {
    open(
      data({
        pairs: [
          {
            ...pair,
            a: { ...pair.a, accounts: noAccounts },
            b: { ...pair.b, accounts: noAccounts },
          },
        ],
      }),
    )
    expect(screen.getByText(`due from ${other.name}`)).toBeVisible()
    expect(screen.getByText('₦570,000,000.00')).toBeVisible()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('says a pair with a side not started can’t be compared yet, with no link for that side', () => {
    open(
      data({
        pairs: [
          {
            ...pair,
            b: { ...pair.b, started: false, net: '0.00' },
            state: 'cant_compare',
            difference: null,
          },
        ],
      }),
    )
    expect(screen.getByText("Can't compare yet")).toBeVisible()
    expect(screen.getByText('Books not started')).toBeVisible()
    expect(screen.getByText(`Can't compare until ${other.name}'s books start.`)).toBeVisible()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('shows an untagged balance in place of "nothing owed"', () => {
    open(
      data({
        untagged: [
          {
            entityId: victoria.id,
            name: victoria.name,
            accountName: '1710 Due from related companies',
            amount: '0.01',
            source: 'posted',
          },
        ],
      }),
    )
    expect(screen.getByRole('listitem')).toHaveTextContent('₦0.01')
    expect(screen.queryByText(EMPTY)).toBeNull()
  })

  it('does not claim nothing is owed when the only pairs are outside the viewer’s access', () => {
    open(data({ hiddenPairs: 1 }))
    expect(screen.getByText('1 pair involves a company outside your access.')).toBeVisible()
    expect(screen.queryByText(EMPTY)).toBeNull()
    expect(screen.getByText('Nothing owed between the companies you can see.')).toBeVisible()
  })

  it('names the top bar’s company when it narrows to nothing, and Show all clears it', async () => {
    router.search = { entity: victoria.id }
    open(data())
    expect(screen.getByText(`Pairs with ${victoria.name} ·`, { exact: false })).toBeVisible()
    expect(
      screen.getByText(
        `Nothing owed between ${victoria.name} and the other companies as at this day.`,
      ),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Show all companies' }))
    const to = router.navigate.mock.calls.at(-1)?.[0]
    expect(to?.search({ entity: victoria.id })).toEqual({ entity: undefined })
  })
})

describe('Between companies: As at', () => {
  const type = (value: string) =>
    fireEvent.change(screen.getByLabelText('As at'), { target: { value } })
  const asked = () => router.navigate.mock.calls.at(-1)?.[0]?.search({})

  it('puts a past day in the address and keeps today out of it', () => {
    router.search = { asAt: '2028-02-29' }
    open(data({ asAt: '2028-02-29' }))
    type('2027-12-31')
    expect(asked()).toEqual({ asAt: '2027-12-31' })
    type('2028-03-02')
    expect(asked()).toEqual({ asAt: undefined })
  })

  it('says a day before 1900 is too early and asks for nothing', () => {
    open(data())
    type('1899-12-31')
    expect(screen.getByRole('alert')).not.toBeEmptyDOMElement()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('never leaves a future day in the field over today’s figures without saying so', async () => {
    open(data())
    type('2029-01-01')
    expect(router.navigate).not.toHaveBeenCalled()
    const field = screen.getByLabelText<HTMLInputElement>('As at')
    await waitFor(
      () =>
        expect({
          field: field.value,
          message: screen.getByRole('alert').textContent,
        }).not.toEqual({ field: '2029-01-01', message: '' }),
      { timeout: 1500 },
    )
  })
})
