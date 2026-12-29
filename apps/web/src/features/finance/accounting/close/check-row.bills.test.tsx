import { screen } from '@testing-library/react'
import type { CloseCheck } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { CheckRow } from './check-row'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
    search,
  }: {
    children: ReactNode
    to: string
    params?: unknown
    search?: unknown
  }) => (
    <a href={to} data-params={JSON.stringify(params)} data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))

holdNetwork()

const features = (keys: string[]) =>
  keys.map((key) => ({ key: key as 'finance', earlyAccess: false }))
const ALL = [
  'finance',
  'finance.ledger',
  'finance.vendor_bills',
  'projects',
  'projects.procurement',
]
const me = testMe('owner', { features: features(ALL) })

// The bills' two checklist items (Finance slice 8): trade payables opens Bills for the company;
// goods over 60 days with no bill opens the one PO behind them, and each delivery opens its PO.

const payables: CloseCheck = {
  key: 'trade_payables',
  state: 'open',
  title: 'Trade payables',
  detail: '1 vendor differs from open bills · ₦80,000.00',
  count: 1,
  amount: '80000.00',
  rows: [{ label: 'BUA Distributors Ltd', amount: '80000.00', subscriptionId: null }],
  more: 0,
  link: { kind: 'bills', entityId: 'v' },
}

const goods: CloseCheck = {
  key: 'goods_unbilled',
  state: 'open',
  title: 'Goods received over 60 days ago',
  detail: '1 delivery over 60 days without a bill · ₦11,760,000.00',
  count: 1,
  amount: '11760000.00',
  rows: [
    {
      label: 'GRN-0003 · BUA Distributors Ltd · 72 days',
      amount: '11760000.00',
      subscriptionId: null,
      purchaseOrderId: 'po-7',
    },
  ],
  more: 0,
  link: { kind: 'purchase_order', purchaseOrderId: 'po-7', reference: 'PO-0007' },
}

const show = (check: CloseCheck, who = me) =>
  renderWithMe(
    <ul>
      <CheckRow check={check} />
    </ul>,
    who,
  )

describe('the bills items on the checklist', () => {
  it('trade payables opens Bills to pay for the company', () => {
    show(payables)
    const to = screen.getByRole('link', { name: 'Open bills to pay' })
    expect(to.getAttribute('href')).toBe('/finance/bills/{-$billId}')
    expect(JSON.parse(to.getAttribute('data-search') ?? '{}')).toEqual({ entity: 'v' })
    // A vendor's row is words: the difference is on the ledger, not a bill.
    expect(screen.queryByRole('link', { name: 'BUA Distributors Ltd' })).toBeNull()
  })

  it('goods with no bill opens their PO, and the delivery opens it too', () => {
    show(goods)
    const to = screen.getByRole('link', { name: 'Open PO-0007' })
    expect(to.getAttribute('href')).toBe('/purchase-orders/$poId')
    expect(JSON.parse(to.getAttribute('data-params') ?? '{}')).toEqual({ poId: 'po-7' })
    const row = screen.getByRole('link', { name: 'GRN-0003 · BUA Distributors Ltd · 72 days' })
    expect(JSON.parse(row.getAttribute('data-params') ?? '{}')).toEqual({ poId: 'po-7' })
  })

  it('goods spread over several POs has no item link, only each row’s', () => {
    show({ ...goods, link: null })
    expect(screen.queryByRole('link', { name: /^Open / })).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('shows rows as words and leaves out the PO action for someone who can’t open purchase orders', () => {
    const without = testMe('owner', {
      features: features(
        ALL.filter((k) => k !== 'projects.procurement' && k !== 'finance.vendor_bills'),
      ),
    })
    show(goods, without)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('GRN-0003 · BUA Distributors Ltd · 72 days')).toBeDefined()
    expect(screen.queryByText('Open PO-0007')).toBeNull()
  })

  it('trade payables offers no link without bills', () => {
    show(payables, testMe('owner', { features: features(['finance', 'finance.ledger']) }))
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText('Open bills to pay')).toBeNull()
  })
})
