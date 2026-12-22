import { render, screen } from '@testing-library/react'
import type { ProjectRow } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ProjectsCards } from './projects-cards'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a href="/projects/x" className={className}>
      {children}
    </a>
  ),
}))

const row = (overrides: Partial<ProjectRow>): ProjectRow => ({
  id: '0193a000-0000-7000-8000-000000000001',
  name: 'Victoria Gardens Phase 2',
  type: 'residential_estate',
  status: 'in_construction',
  entity: { id: '0193a000-0000-7000-8000-000000000002', name: 'Victoria Gardens Dev. Ltd' },
  location: { state: 'Lagos', lga: 'Eti-Osa', area: 'Ajah' },
  currentPhase: 'superstructure',
  progressPercent: '47.50',
  plannedPercent: '52.00',
  schedule: { behind: true, daysBehind: 12 },
  nextMilestone: {
    id: '0193a000-0000-7000-8000-000000000201',
    name: 'Roof slab · Block C',
    plannedOn: '2026-11-18',
    forecastOn: '2026-11-18',
    status: 'late',
  },
  manager: { name: 'Kunle Ojo' },
  plannedHandoverOn: '2027-07-28',
  archivedAt: null,
  budget: null,
  ...overrides,
})

describe('Projects on a phone', () => {
  it('says how late once: the Behind chip, not a second "12 days late"', () => {
    render(<ProjectsCards rows={[row({})]} today="2026-11-30" />)

    expect(screen.getByText('Behind · 12 days')).toBeInTheDocument()
    expect(screen.queryByText('12 days late')).not.toBeInTheDocument()
    expect(screen.getByText('48%')).toBeInTheDocument()
  })

  it('leads the company line with the budget once there is a BoQ, and leaves it out without one', () => {
    render(
      <ProjectsCards
        rows={[
          row({ budget: '3100000000.00' }),
          row({ id: '0193a000-0000-7000-8000-000000000003', name: 'Lekki Pearl', budget: '0.00' }),
        ]}
        today="2026-11-30"
      />,
    )

    const [victoria, lekki] = screen.getAllByRole('listitem')
    expect(victoria).toHaveTextContent('₦3.1bn · Victoria Gardens Dev. Ltd')
    expect(lekki).not.toHaveTextContent('₦')
  })
})
