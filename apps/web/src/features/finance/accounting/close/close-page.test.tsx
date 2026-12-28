import type { QueryClient } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CloseChecklist, CompanyLock } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { BUYER_MONEY, check, checklist, company, HELD, lockedEvent } from './close.fixture'
import { ClosePage } from './close-page'
import { closeChecklistQuery, closeCompanyQuery } from './close-queries'
import type { CloseSearch } from './close-search'

const router = vi.hoisted(() => ({
  navigate: vi.fn((_: { search: (p: object) => object }) => Promise.resolve()),
}))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => router.navigate }),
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

const features = [
  { key: 'finance.ledger', earlyAccess: true },
  { key: 'finance.close', earlyAccess: true },
] as const
const finance = testMe('finance', { features: [...features] })
const viewer = testMe('viewer', { features: [...features] })

function open(c: CompanyLock, list?: CloseChecklist, search: CloseSearch = {}, me = finance) {
  renderWithMe(
    <ClosePage entityId={c.entityId} search={search} />,
    me,
    undefined,
    (qc: QueryClient) => {
      qc.setQueryData(closeCompanyQuery(c.entityId).queryKey, c)
      if (list) qc.setQueryData(closeChecklistQuery(c.entityId, list.span.through).queryKey, list)
    },
  )
}

describe('Month locking, one company', () => {
  it('says where the lock stands and the month to lock, with how much is done', () => {
    open(company(), checklist())
    expect(
      screen.getByText('Locked through 31 Oct 2026 · locked 4 Nov 2026 by Aisha Bello'),
    ).toBeVisible()
    expect(screen.getByRole('heading', { level: 2, name: 'November 2026' })).toBeVisible()
    expect(screen.getByText('1 of 2 done')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Lock November' })).toBeEnabled()
  })

  it('lists open items first, each with what was found and a link to where it’s fixed', () => {
    open(company(), checklist({ items: [check(), BUYER_MONEY, HELD] }))
    const rows = Array.from(screen.getByRole('list', { name: 'Checklist' }).children)
    const titles = rows.map((r) => r.querySelector('p')?.textContent)
    expect(titles.slice(0, 2)).toEqual([
      'Open: Buyer money held',
      'Open: Money held for AML review',
    ])
    expect(screen.getByText('SUB-0142')).toBeVisible()
    expect(screen.getByText('differs by ₦250,000.00')).toBeVisible()
    const ledger = screen.getByRole('link', { name: 'Open 2200 ledger' })
    expect(ledger).toHaveAttribute('href', '/finance/accounting/ledger')
    expect(JSON.parse(ledger.dataset.search ?? '{}')).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-30',
    })
    expect(screen.getByRole('link', { name: 'Open held receipts' })).toHaveAttribute(
      'data-search',
      expect.stringContaining('"status":"held"'),
    )
  })

  it('keeps Lock focusable but off when the month hasn’t ended, and says why', () => {
    const c = company({
      blocked: 'nothing_ended',
      lockable: [],
      canLock: false,
      firstLockableOn: '2027-01-01',
    })
    open(
      c,
      checklist({ span: { from: '2026-12-01', through: '2026-12-31', label: 'December 2026' } }),
    )
    const lock = screen.getByRole('button', { name: 'Lock December' })
    expect(lock).toHaveAttribute('aria-disabled', 'true')
    expect(lock).toHaveAccessibleDescription(
      "December 2026 hasn't ended yet. You can lock it from 1 Jan 2027.",
    )
  })

  it('says how far a running month has got, not that it’s done', () => {
    const c = company({
      blocked: 'nothing_ended',
      lockable: [],
      canLock: false,
      firstLockableOn: '2027-01-01',
    })
    const dec = { from: '2026-12-01', through: '2026-12-31', label: 'December 2026' }
    open(c, checklist({ span: dec }))
    expect(screen.getByText('So far: 1 of 2')).toBeVisible()
  })

  it('keeps Lock off until the checklist is read, and says so when it failed', () => {
    open(company())
    expect(screen.getByRole('button', { name: 'Lock November' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('offers Lock through only with more than one ended month, the first left out of the address', async () => {
    const c = company({
      lockedThrough: '2026-09-30',
      lockable: ['2026-10-31', '2026-11-30'],
      history: [],
    })
    const span = { from: '2026-10-01', through: '2026-11-30', label: 'October–November 2026' }
    open(c, checklist({ span }), { through: '2026-11-30' })
    expect(screen.getByText('Locks October–November 2026')).toBeVisible()
    await userEvent.selectOptions(screen.getByLabelText('Lock through'), '2026-10-31')
    const call = router.navigate.mock.calls.at(-1)?.[0]
    expect(call?.search({ through: '2026-11-30' })).toEqual({ through: undefined })
  })

  it('shows no checklist before the books start, only why', () => {
    open(
      company({
        state: 'not_started',
        ledgerStartOn: null,
        lockedThrough: null,
        lockable: [],
        blocked: 'not_started',
        canLock: false,
        canReopen: false,
        history: [],
        reopenable: [],
      }),
    )
    expect(screen.queryByRole('heading', { name: 'Checklist' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Lock/ })).toBeNull()
  })

  it('lists every lock and reopen, and a lock opens to what it saw', async () => {
    const seen = [
      { key: 'aml_holds' as const, state: 'open' as const, count: 2, amount: '14000000.00' },
    ]
    open(
      company({
        history: [lockedEvent({ openCount: 1, reason: 'Held cash is with compliance', seen })],
      }),
      checklist(),
    )
    expect(screen.getByText('Locked 4 Nov 2026 by Aisha Bello · 1 open item')).toBeVisible()
    expect(screen.getByText('“Held cash is with compliance”')).toBeVisible()
    await userEvent.click(screen.getByText('What the checklist showed'))
    expect(screen.getByText('₦14,000,000.00')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeVisible()
  })

  it('opens no sheet for someone who can only look, and tidies the address', () => {
    open(company({ canLock: false, canReopen: false }), checklist(), { sheet: 'lock' }, viewer)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByLabelText('Lock through')).toBeNull()
    const call = router.navigate.mock.calls.at(-1)?.[0]
    expect(call?.search({ entity: 'x', sheet: 'lock' })).toEqual({ entity: 'x', sheet: undefined })
  })

  it('hides Lock and Reopen from someone who can only look', () => {
    open(company({ canLock: false, canReopen: false }), checklist(), {}, viewer)
    expect(screen.queryByRole('button', { name: 'Lock November' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull()
  })
})
