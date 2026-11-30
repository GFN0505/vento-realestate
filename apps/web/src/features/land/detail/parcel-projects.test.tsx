import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ParcelProjects } from './parcel-projects'

type LinkProps = { to: string; params: Record<string, string>; children: ReactNode }

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children }: LinkProps) => (
    <a href={to.replace(/\$(\w+)/, (_m, key: string) => params[key] ?? '')}>{children}</a>
  ),
}))

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`
const vgp2 = { id: id(1), name: 'Victoria Gardens Phase 2', status: 'in_construction' as const }

describe('the In development line', () => {
  it('links to the project built on the parcel', () => {
    render(<ParcelProjects parcel={{ projects: [vgp2], hiddenProjects: 0 }} />)
    expect(screen.getByText(/In development ·/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Victoria Gardens Phase 2' })).toHaveAttribute(
      'href',
      `/projects/${id(1)}`,
    )
  })

  it('names every open project and leaves out finished ones', () => {
    const projects = [
      vgp2,
      { id: id(2), name: 'Victoria Gardens Phase 3', status: 'planning' as const },
      { id: id(3), name: 'Victoria Gardens Phase 1', status: 'handed_over' as const },
    ]
    render(<ParcelProjects parcel={{ projects, hiddenProjects: 0 }} />)
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Victoria Gardens Phase 2',
      'Victoria Gardens Phase 3',
    ])
  })

  it("counts projects in companies the viewer can't see without naming them", () => {
    render(<ParcelProjects parcel={{ projects: [vgp2], hiddenProjects: 2 }} />)
    expect(screen.getByText(/and 2 more in companies you can't see/)).toBeInTheDocument()
  })

  it('says a hidden project is built on the parcel when none can be named', () => {
    render(<ParcelProjects parcel={{ projects: [], hiddenProjects: 1 }} />)
    expect(screen.queryByText(/In development/)).not.toBeInTheDocument()
    expect(
      screen.getByText("A project in a company you can't see is built on this parcel"),
    ).toBeInTheDocument()
  })

  it('shows nothing on a parcel with no open project', () => {
    const { container } = render(
      <ParcelProjects
        parcel={{ projects: [{ ...vgp2, status: 'completed' }], hiddenProjects: 0 }}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows nothing when Projects sent no links (not available, or no Projects view)', () => {
    const { container } = render(<ParcelProjects parcel={{}} />)
    expect(container).toBeEmptyDOMElement()
  })
})
