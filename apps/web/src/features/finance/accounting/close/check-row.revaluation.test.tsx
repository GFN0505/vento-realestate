import { render, screen } from '@testing-library/react'
import { type CloseCheck, revalueAtText } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CheckRow } from './check-row'
import { checkLinkText } from './check-words'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, search }: { children: ReactNode; to: string; search?: unknown }) => (
    <a href={to} data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))

const link = { kind: 'revaluation' as const, entityId: 'v', on: '2026-12-31' }

const check: CloseCheck = {
  key: 'revaluation',
  state: 'open',
  title: 'Revaluation',
  detail: "1 foreign balance isn't at the 31 Dec 2026 rate · net gain ₦189,000.00",
  count: 1,
  amount: '189000.00',
  rows: [{ label: '1150-01 Bank: Access GBP', amount: '189000.00', subscriptionId: null }],
  more: 0,
  link,
}

describe('the revaluation item on the checklist', () => {
  it('says what would move, and links to the run page for the company and month-end', () => {
    render(
      <ul>
        <CheckRow check={check} />
      </ul>,
    )
    expect(screen.getByText(check.detail)).toBeDefined()
    expect(screen.getByText('1150-01 Bank: Access GBP')).toBeDefined()
    const to = screen.getByRole('link', { name: 'Revalue at 31 Dec 2026' })
    expect(to.getAttribute('href')).toBe('/finance/accounting/revaluation')
    expect(JSON.parse(to.getAttribute('data-search') ?? '{}')).toEqual({
      entity: 'v',
      on: '2026-12-31',
    })
  })

  it('names the date on the link, and once done opens the run instead', () => {
    expect(checkLinkText(link)).toBe(revalueAtText('2026-12-31'))
    expect(checkLinkText(link, 'open')).toBe(revalueAtText('2026-12-31'))
    expect(checkLinkText(link, 'done')).toBe('Open revaluation')
  })
})
