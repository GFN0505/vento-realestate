import { screen } from '@testing-library/react'
import type { CheckLink, CloseCheck } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { CheckRow } from './check-row'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, search }: { children: ReactNode; to: string; search?: unknown }) => (
    <a href={to} data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))

holdNetwork()

// Finance slice 13's two checklist items: they open Unmatched money in and the company's Paystack
// card, only for members who have Paystack payments.

const features = (keys: string[]) =>
  keys.map((key) => ({ key: key as 'finance', earlyAccess: false }))
const ALL = ['finance', 'finance.ledger', 'finance.paystack']

const check = (link: CheckLink): CloseCheck => ({
  key: 'paystack_clearing',
  state: 'open',
  title: 'Paystack clearing',
  detail: '₦2,000.00 differs',
  count: 1,
  amount: '2000.00',
  rows: [],
  more: 0,
  link,
})

const show = (link: CheckLink, keys = ALL) =>
  renderWithMe(
    <ul>
      <CheckRow check={check(link)} />
    </ul>,
    testMe('owner', { features: features(keys) }),
  )

const CASES = [
  [
    { kind: 'unmatched', entityId: 'v' },
    'Open Unmatched money in',
    '/finance/unmatched',
    { entity: 'v' },
  ],
  [
    { kind: 'paystack_settlements', entityId: 'v' },
    'Open Paystack settlements',
    '/settings/integrations',
    { entity: 'v', panel: 'settlements', company: 'v' },
  ],
] as const

describe('the Paystack items on the checklist', () => {
  it.each(CASES)('open the company’s queue or settlements (%o)', (link, name, href, search) => {
    show(link)
    const to = screen.getByRole('link', { name })
    expect(to.getAttribute('href')).toBe(href)
    expect(JSON.parse(to.getAttribute('data-search') ?? '{}')).toEqual(search)
  })

  it.each(CASES)('offer no link without Paystack payments (%o)', (link) => {
    show(link, ['finance', 'finance.ledger'])
    expect(screen.queryByRole('link')).toBeNull()
  })
})
