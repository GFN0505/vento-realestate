import { render, screen } from '@testing-library/react'
import { type CloseCheck, revalueAtText } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { CheckRow } from './check-row'
import { checkLinkText } from './check-words'

const link = { kind: 'revaluation' as const, entityId: 'v', on: '2026-12-31' }

const check: CloseCheck = {
  key: 'revaluation',
  state: 'open',
  title: 'Revaluation',
  detail: "1 foreign balance isn't at the 31 Dec 2026 rate · ₦189,000.00",
  count: 1,
  amount: '189000.00',
  rows: [{ label: '1150-01 Bank: Access GBP', amount: '189000.00', subscriptionId: null }],
  more: 0,
  link,
}

describe('the revaluation item on the checklist', () => {
  it('says what would move, with no link to a page that isn’t built yet', () => {
    render(
      <ul>
        <CheckRow check={check} />
      </ul>,
    )
    expect(screen.getByText(check.detail)).toBeDefined()
    expect(screen.getByText('1150-01 Bank: Access GBP')).toBeDefined()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('has the link’s words ready for the page', () => {
    expect(checkLinkText(link)).toBe(revalueAtText('2026-12-31'))
  })
})
