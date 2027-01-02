import { screen } from '@testing-library/react'
import type { ApprovalRuleRow } from '@vento/shared'
import { testMe, testRoles } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { DeleteRuleConfirm } from './delete-rule-confirm'

// B7 (decision 0098, coordinator answer 1): without its rule, a change to the bank details buyers
// see is refused, so deleting the rule must say it stops those changes, not that they go ahead.

const row: ApprovalRuleRow = {
  id: '01900000-0000-7000-8000-0000000000e1',
  version: 1,
  actionKey: 'finance.bank_account.show',
  minAmount: null,
  whenText: 'Any amount',
  steps: [],
  chain: 'Owner',
  entities: 'all',
  extraCondition: 'Not whoever asked for it',
  gaps: [],
  updatedAt: '2027-01-02T09:00:00.000Z',
}

describe('deleting the bank account rule', () => {
  it('says the change is refused without it', () => {
    renderWithMe(
      <DeleteRuleConfirm row={row} onOpenChange={vi.fn()} onDeleted={vi.fn()} />,
      testMe('owner'),
      testRoles(),
    )
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).not.toHaveTextContent('won’t need this approval')
    expect(dialog).not.toHaveTextContent("won't need this approval")
    expect(dialog).toHaveTextContent(/refused|can['’]t|stop/i)
  })
})
