import { render, screen, within } from '@testing-library/react'
import type { BudgetView } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { costId } from './boq.fixture'
import { BudgetBars } from './budget-bars'
import { budgetFacts } from './budget-values'

const figures = (budget: string, spent: string, over: BudgetView['totals']['overBy'] = null) => ({
  budget,
  originalBudget: budget,
  committed: '0.00',
  actual: spent,
  spent,
  remaining: over ? `-${over.amount}` : '0.00',
  usedPercent: '0.0',
  overBy: over,
})

function view(): BudgetView {
  return {
    phases: [
      {
        phaseId: costId(102),
        phase: 'substructure',
        ...figures('550000000.00', '578000000.00', { amount: '28000000.00', percent: '5.1' }),
      },
      { phaseId: costId(103), phase: 'superstructure', ...figures('930000000.00', '0.00') },
    ],
    totals: figures('1480000000.00', '578000000.00'),
    baselinedAt: null,
    baselinedBy: null,
    canBaseline: false,
    costsFrom: 'purchasing',
    baselines: [],
    canSupersede: false,
  }
}

describe('Budget vs actual bars', () => {
  it('words an overrun in rose beside the phase, never colour alone', () => {
    render(<BudgetBars view={view()} caption={null} />)
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Substructure')
    expect(rows[0]).toHaveTextContent('₦28,000,000 over · +5.1% · ₦578,000,000 of ₦550,000,000')
    expect(within(rows[0] as HTMLElement).getByText(/over · \+5\.1%/)).toHaveClass(
      'text-status-rose-fg',
    )
    expect(rows[1]).toHaveTextContent('₦0 of ₦930,000,000')
    expect(rows[1]).not.toHaveTextContent('over')
  })

  it("puts Remaining's overrun in its fact note, in rose", () => {
    const facts = budgetFacts({
      ...figures('550000000.00', '578000000.00', { amount: '28000000.00', percent: '5.1' }),
    })
    expect(facts.at(-1)).toMatchObject({
      label: 'Remaining',
      value: '−₦28m',
      note: '₦28,000,000 over · +5.1%',
      rose: true,
    })
  })

  it('before any spend shows empty tracks and one caption, and a phase with no budget says so', () => {
    const v = view()
    const zero = (budget: string) => ({
      budget,
      originalBudget: null,
      committed: '0.00',
      actual: '0.00',
      spent: '0.00',
      remaining: budget,
      usedPercent: null,
      overBy: null,
    })
    v.phases = [
      { phaseId: costId(102), phase: 'substructure', ...zero('550000000.00') },
      { phaseId: costId(108), phase: 'handover', ...zero('0.00') },
    ]
    v.totals = zero('550000000.00')
    const { container } = render(
      <BudgetBars view={v} caption="No spending yet. Bars fill as deliveries are recorded." />,
    )
    expect(screen.getByText('No spending yet. Bars fill as deliveries are recorded.')).toBeVisible()
    expect(container.querySelectorAll('.bg-primary, .bg-status-rose')).toHaveLength(0)
    expect(screen.queryByText('Spent')).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('No budget set')
  })
})
