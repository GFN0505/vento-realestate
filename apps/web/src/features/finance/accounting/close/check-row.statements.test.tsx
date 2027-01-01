import { screen } from '@testing-library/react'
import type { CheckLink, CloseCheck } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { CheckRow } from './check-row'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params }: { children: ReactNode; to: string; params?: unknown }) => (
    <a href={to} data-params={JSON.stringify(params)}>
      {children}
    </a>
  ),
}))

holdNetwork()

// Finance slice 14: the Bank statements item opens the statement's matching page, and the
// Unmatched money in item opens for someone with bank statements but no Paystack.

const features = (keys: string[]) =>
  keys.map((key) => ({ key: key as 'finance', earlyAccess: false }))
const STATEMENT = '01900000-0000-7000-8000-000000000100'

const check = (link: CheckLink): CloseCheck => ({
  key: 'bank_statements',
  state: 'open',
  title: 'Bank statements',
  detail: 'Wema Bank ··6789 differs by ₦45,000.00',
  count: 1,
  amount: '45000.00',
  rows: [],
  more: 0,
  link,
})

const show = (link: CheckLink, keys: string[]) =>
  renderWithMe(
    <ul>
      <CheckRow check={check(link)} />
    </ul>,
    testMe('owner', { features: features(keys) }),
  )

describe('the Bank statements item on the checklist', () => {
  it('opens the statement with bank statements on', () => {
    show({ kind: 'bank_statement', statementId: STATEMENT }, ['finance', 'finance.bank_import'])
    const to = screen.getByRole('link', { name: 'Open the bank statement' })
    expect(to.getAttribute('href')).toBe('/finance/bank-accounts/statements/$statementId')
    expect(JSON.parse(to.getAttribute('data-params') ?? '{}')).toEqual({ statementId: STATEMENT })
  })

  it('offers no link without it', () => {
    show({ kind: 'bank_statement', statementId: STATEMENT }, ['finance', 'finance.paystack'])
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('opens Unmatched money in for bank lines without Paystack', () => {
    show({ kind: 'unmatched', entityId: 'v' }, ['finance', 'finance.bank_import'])
    expect(screen.getByRole('link', { name: 'Open Unmatched money in' })).toBeInTheDocument()
  })
})
