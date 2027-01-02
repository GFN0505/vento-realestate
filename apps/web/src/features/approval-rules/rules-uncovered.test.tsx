import { screen } from '@testing-library/react'
import { type ApprovalRulesList, uncoveredText } from '@vento/shared'
import { testMe, testRoles } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { RulesCards } from './rules-cards'
import { RulesTable } from './rules-table'

// B7 (decision 0098): with its rule deleted, a change to the bank details buyers see is refused.
// The rules screen must say so, never "No approval needed. It happens at once."

const text = uncoveredText('finance.bank_account.show', null)

const groups: ApprovalRulesList['items'] = [
  {
    actionKey: 'finance.bank_account.show',
    label: 'Change the bank details buyers see',
    module: 'finance',
    belowThreshold: null,
    rules: [],
    uncovered: [{ entity: null, text }],
  },
]

const views = [
  ['table', <RulesTable key="t" groups={groups} onEdit={vi.fn()} onDelete={vi.fn()} />],
  ['phone cards', <RulesCards key="c" groups={groups} onEdit={vi.fn()} />],
] as const

describe('an action that is refused without a rule', () => {
  it.each(views)('says it is refused in the %s', (_name, view) => {
    renderWithMe(view, testMe('owner'), testRoles())
    expect(screen.queryByText(/It happens at once/)).toBeNull()
    expect(screen.getByText(text)).toBeVisible()
  })
})
