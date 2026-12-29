import type { QueryClient } from '@tanstack/react-query'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  NEVER_REVALUED_NOTE,
  type RevaluationCompany,
  type RevaluationPreview,
} from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { COMPANY_ID, company, preview, RATE_29_OCT, unit } from './revaluation.fixture'
import { RevaluationPage } from './revaluation-page'
import { revaluationCompanyQuery, revaluationPreviewQuery } from './revaluation-queries'
import { picksOf, type RevaluationSearch, validateRevaluationSearch } from './revaluation-search'

const router = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn((_: { search: (p: object) => object }) => Promise.resolve()),
}))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useSearch: () => router.search, useNavigate: () => router.navigate }),
  useRouter: () => ({ history: { location: { state: {} }, back: () => {} } }),
  Link: ({ children, to, search }: { children: ReactNode; to: string; search?: unknown }) => (
    <a href={to} data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()
beforeEach(() => router.navigate.mockClear())

const features = [{ key: 'finance.ledger', earlyAccess: true }] as const
const finance = testMe('finance', { features: [...features] })
const viewer = testMe('viewer', { features: [...features] })

function open(
  o: {
    c?: RevaluationCompany
    p?: RevaluationPreview
    search?: RevaluationSearch
    me?: typeof finance
  } = {},
) {
  const c = o.c ?? company()
  const p = o.p ?? preview()
  router.search = { ...(o.search ?? {}) }
  const s = validateRevaluationSearch(router.search)
  renderWithMe(
    <RevaluationPage entityId={COMPANY_ID} />,
    o.me ?? finance,
    undefined,
    (qc: QueryClient) => {
      qc.setQueryData(revaluationCompanyQuery(COMPANY_ID).queryKey, c)
      const input = { entityId: COMPANY_ID, on: p.on, rates: picksOf(s) }
      qc.setQueryData(revaluationPreviewQuery(input).queryKey, p)
    },
  )
}

/** What the last navigation would make of `prev`. */
const lastSearch = (prev: object = {}) => router.navigate.mock.calls.at(-1)?.[0].search(prev)

describe('Revaluation, one company', () => {
  it('opens on the oldest month-end not revalued, with each balance, its rate and what it moves', () => {
    open()
    expect(screen.getByLabelText('Date')).toHaveValue('2026-10-31')
    const table = screen.getByRole('table', { name: 'Foreign balances' })
    const bank = within(table).getByRole('row', { name: /Access GBP/ })
    expect(bank).toHaveTextContent('₦24,696,000.00')
    expect(bank).toHaveTextContent('₦1,975.00')
    expect(bank).toHaveTextContent('CBN · Fri 30 Oct 2026')
    expect(bank).toHaveTextContent('₦24,885,000.00')
    expect(bank).toHaveTextContent('+₦189,000.00 gain')
    const refund = within(table).getByRole('row', { name: /SUB-0007\s·\sRefunds\spayable/ })
    expect(refund).toHaveTextContent('£9,000.00')
    expect(refund).toHaveTextContent('−₦135,000.00 loss')
    expect(
      screen.getByText('Gain ₦54,000.00 to 7110 FX gains and losses: unrealised'),
    ).toBeVisible()
    expect(screen.getByText(NEVER_REVALUED_NOTE)).toBeVisible()
    expect(screen.getByText('Not revalued yet')).toBeVisible()
  })

  it('folds balances already at the rate, and says a paid one clears its kobo', () => {
    const still = unit({
      key: 'bank:GBP:2',
      accountLabel: '1150-04 Bank: Wema GBP',
      difference: '0.00',
    })
    const settled = unit({
      key: 'refund:GBP:SUB-0009',
      accountLabel: 'SUB-0009 · Refunds payable',
      balance: '0.00',
      carryingNgn: '-0.01',
      newNgn: '0.00',
      difference: '0.01',
      settled: true,
    })
    open({ p: preview({ units: [unit(), settled, still] }) })
    expect(screen.getByText('Paid in full · clears ₦0.01')).toBeVisible()
    expect(
      screen.getByText('1 balance already at this rate', { selector: 'summary' }),
    ).toBeVisible()
    expect(screen.getByRole('table', { name: 'Foreign balances' })).not.toHaveTextContent(
      'Wema GBP',
    )
  })

  it('Change puts the picked rate in the address; another date starts again with its own rates', async () => {
    open({ search: { gbp: RATE_29_OCT } })
    await userEvent.selectOptions(screen.getByLabelText(/^Change/), RATE_29_OCT)
    expect(lastSearch()).toMatchObject({ gbp: RATE_29_OCT })
    await userEvent.selectOptions(screen.getByLabelText('Date'), '2026-11-30')
    expect(lastSearch({ gbp: RATE_29_OCT })).toMatchObject({ on: '2026-11-30', gbp: undefined })
  })

  it('a missing rate says so, offers Add GBP rate, and Post stays off with the reason', async () => {
    const missing = 'Add the GBP closing rate for 30 Nov 2026 first.'
    open({
      search: { on: '2026-11-30' },
      p: preview({
        on: '2026-11-30',
        label: '30 Nov 2026',
        rates: [
          { currency: 'GBP', chosen: null, options: [], missing: true, usedByLastRun: false },
        ],
        units: [unit({ rate: null, newNgn: null, difference: null })],
        blocked: 'rate_missing',
        message: missing,
      }),
    })
    expect(screen.getByText('No GBP rate for 30 Nov 2026 or the 7 days before.')).toBeVisible()
    const post = screen.getByRole('button', { name: 'Post revaluation' })
    expect(post).toHaveAttribute('aria-disabled', 'true')
    expect(post).toHaveAccessibleDescription(missing)
    await userEvent.click(post)
    expect(router.navigate).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Add GBP rate' }))
    expect(lastSearch()).toMatchObject({ sheet: 'add', currency: 'GBP' })
  })

  it('a locked month says so in the server’s words', () => {
    const locked =
      'October 2026 is locked for Parkview Residences SPV Ltd. Ask for October to be reopened to revalue it.'
    open({ search: { on: '2026-10-31' }, p: preview({ blocked: 'locked', message: locked }) })
    expect(screen.getByRole('button', { name: 'Post revaluation' })).toHaveAccessibleDescription(
      locked,
    )
  })

  it('Post opens the confirmation from the address', async () => {
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Post revaluation' }))
    expect(lastSearch()).toMatchObject({ sheet: 'post' })
  })

  it('a view-only member reads the figures but has no Post and no Add rate', () => {
    open({
      me: viewer,
      p: preview({
        rates: [
          { currency: 'GBP', chosen: null, options: [], missing: true, usedByLastRun: false },
        ],
        blocked: 'rate_missing',
        message: 'Add the GBP closing rate for 31 Oct 2026 first.',
      }),
    })
    expect(screen.queryByRole('button', { name: 'Post revaluation' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add GBP rate' })).toBeNull()
  })
})
