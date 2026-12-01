import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { projectFixture } from './project.fixture'
import { ProjectFacts } from './project-facts'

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
})
