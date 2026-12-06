import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { projectFixture } from './project.fixture'
import { budgetUsedFact, ProjectFacts } from './project-facts'

describe('Project facts', () => {
  it('on the site tabs, gives phones one line instead of three cards', () => {
    const { container } = render(<ProjectFacts project={projectFixture()} compact />)

    const line = container.querySelector('p')
    expect(line).toHaveTextContent('46% · Behind 12 days · Handover 28 Jul 2027')
    expect(line).toHaveClass('md:hidden')
    expect(screen.getByText('Planned units').closest('dl')).toHaveClass('max-md:hidden')
  })

  it('keeps the three cards everywhere else', () => {
    render(<ProjectFacts project={projectFixture()} />)

    expect(screen.queryByText(/Behind 12 days/)).not.toBeInTheDocument()
    expect(screen.getByText('Planned units').closest('dl')).not.toHaveClass('max-md:hidden')
  })

  it('leaves the schedule out when the project is on track or has no handover date', () => {
    const { container } = render(
      <ProjectFacts
        project={projectFixture({
          schedule: { behind: false, daysBehind: null },
          plannedHandoverOn: null,
        })}
        compact
      />,
    )

    expect(container.querySelector('p')).toHaveTextContent(/^46%$/)
  })

  it('adds Budget with BoQ and budget: compact, with the full figure and "Revised from"', () => {
    const costs = {
      budget: '3100000000.00',
      originalTotal: '3050000000.00',
      baselinedAt: '2026-10-01T09:00:00.000Z',
      weightedBy: 'budget' as const,
      unweightedPhases: [],
      committed: '0.00',
      actual: '0.00',
    }
    render(<ProjectFacts project={projectFixture({ costs })} />)

    const fact = screen.getByText('Budget').closest('div')
    expect(fact).toHaveTextContent('₦3.1bn')
    expect(fact).toHaveTextContent('(₦3,100,000,000)')
    expect(fact).toHaveTextContent('Revised from ₦3.05bn')
    expect(screen.getByText('Planned units').closest('dl')).toHaveClass('sm:grid-cols-4')
  })

  it('says when there is no BoQ yet, and leaves Budget out without the feature', () => {
    const costs = {
      budget: '0.00',
      originalTotal: null,
      baselinedAt: null,
      weightedBy: 'default' as const,
      unweightedPhases: [],
      committed: '0.00',
      actual: '0.00',
    }
    const { unmount } = render(<ProjectFacts project={projectFixture({ costs })} />)
    expect(screen.getByText('Budget').closest('div')).toHaveTextContent('—No BoQ yet')
    unmount()

    render(<ProjectFacts project={projectFixture()} />)
    expect(screen.queryByText('Budget')).not.toBeInTheDocument()
  })

  it('shows Budget used and Committed instead of Budget once purchasing is on', () => {
    const costs = {
      budget: '3100000000.00',
      originalTotal: '3050000000.00',
      baselinedAt: '2026-10-01T09:00:00.000Z',
      weightedBy: 'budget' as const,
      unweightedPhases: [],
      committed: '186000000.00',
      actual: '1023000000.00',
    }
    render(<ProjectFacts project={projectFixture({ costs })} purchasing />)

    expect(screen.queryByText('Budget')).not.toBeInTheDocument()
    const used = screen.getByText('Budget used').closest('div')
    expect(used).toHaveTextContent('₦1.21bn')
    expect(used).toHaveTextContent('39% of ₦3.1bn')
    const committed = screen.getByText('Committed').closest('div')
    expect(committed).toHaveTextContent('₦186m')
    expect(committed).toHaveTextContent('(₦186,000,000)')
    expect(committed).toHaveTextContent('On open POs')
  })

  it('works Budget used out on the kobo and turns rose once spending passes the budget', () => {
    const over = budgetUsedFact({
      budget: '100.00',
      originalTotal: null,
      baselinedAt: null,
      weightedBy: 'budget',
      unweightedPhases: [],
      committed: '60.50',
      actual: '50.00',
    })
    expect(over).toMatchObject({ value: '₦110.50', note: '111% of ₦100', rose: true })
  })
})
