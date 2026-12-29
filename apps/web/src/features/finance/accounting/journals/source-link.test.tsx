import { screen } from '@testing-library/react'
import type { SourceTarget } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { SourceLink } from './source-link'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))

holdNetwork()

const PO: SourceTarget = { kind: 'purchase_order', purchaseOrderId: 'p', goodsReceiptId: 'g' }
const SUB: SourceTarget = { kind: 'subscription', subscriptionId: 's' }
const RECEIPT: SourceTarget = { kind: 'receipt', receiptId: 'r' }
const BILL: SourceTarget = { kind: 'vendor_bill', billId: 'b' }

const features = (keys: string[]) =>
  keys.map((key) => ({ key: key as 'finance', earlyAccess: false }))
const ALL = [
  'finance',
  'sales',
  'projects',
  'projects.procurement',
  'finance.ledger',
  'finance.vendor_bills',
]
const me = testMe('owner', { features: features(ALL) })

describe('SourceLink', () => {
  it.each([
    ['a delivery', PO, '/purchase-orders/$poId'],
    ['a sale', SUB, '/sales/subscriptions/{-$subscriptionId}'],
    ['a receipt', RECEIPT, '/finance/receipts/{-$receiptId}'],
    ['a bill', BILL, '/finance/bills/{-$billId}'],
  ])('links %s for someone who can open it', (_name, target, href) => {
    renderWithMe(<SourceLink target={target}>Source</SourceLink>, me)
    expect(screen.getByRole('link', { name: 'Source' })).toHaveAttribute('href', href)
  })

  it.each([
    ['a receipt', RECEIPT, 'finance'],
    ['a sale', SUB, 'sales'],
    ['a delivery', PO, 'projects'],
    ['a bill', BILL, 'finance'],
  ] as const)('is only words for %s without its module', (_name, target, module) => {
    const { member } = me
    if (!member) throw new Error('The owner has a membership')
    renderWithMe(<SourceLink target={target}>Source</SourceLink>, {
      ...me,
      member: { ...member, permissions: { ...member.permissions, [module]: [] } },
    })
    expect(screen.getByText('Source')).toBeVisible()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('is only words for a delivery when the organization has no purchase orders', () => {
    const noOrders = testMe('owner', {
      features: features(ALL.filter((k) => k !== 'projects.procurement')),
    })
    renderWithMe(<SourceLink target={PO}>Source</SourceLink>, noOrders)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('is only words for a bill when the organization has no bills', () => {
    const noBills = testMe('owner', {
      features: features(ALL.filter((k) => k !== 'finance.vendor_bills')),
    })
    renderWithMe(<SourceLink target={BILL}>Source</SourceLink>, noBills)
    expect(screen.queryByRole('link')).toBeNull()
  })
})
