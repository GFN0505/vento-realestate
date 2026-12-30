import { screen } from '@testing-library/react'
import type { CloseCheck } from '@vento/shared'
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

// The WHT items on the checklist (Finance slice 10): they open Taxes on the company and month.

const features = (keys: string[]) =>
  keys.map((key) => ({ key: key as 'finance', earlyAccess: false }))
const ALL = ['finance', 'finance.ledger', 'finance.vendor_bills', 'finance.tax']

const toRemit: CloseCheck = {
  key: 'wht_to_remit',
  state: 'open',
  title: 'WHT to remit',
  detail: '₦300,000.00 of November WHT to the NRS is overdue',
  count: 1,
  amount: '300000.00',
  rows: [],
  more: 0,
  link: { kind: 'taxes', entityId: 'v', month: '2026-11' },
}

const show = (who = testMe('owner', { features: features(ALL) })) =>
  renderWithMe(
    <ul>
      <CheckRow check={toRemit} />
    </ul>,
    who,
  )

describe('the WHT items on the checklist', () => {
  it('open Taxes on the company and month', () => {
    show()
    const to = screen.getByRole('link', { name: 'Open November 2026 in Taxes' })
    expect(to.getAttribute('href')).toBe('/finance/taxes')
    expect(JSON.parse(to.getAttribute('data-search') ?? '{}')).toEqual({
      entity: 'v',
      month: '2026-11',
    })
  })

  it('offer no link without Taxes', () => {
    show(testMe('owner', { features: features(ALL.filter((k) => k !== 'finance.tax')) }))
    expect(screen.queryByRole('link')).toBeNull()
  })
})
