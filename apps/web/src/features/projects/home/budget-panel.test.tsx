import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ProjectsHome } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { projectsHomeQuery } from '../projects-queries'
import { budgetRow } from './budget-words'

vi.mock('./use-home-filter', () => ({
  useHomeFilter: () => ({ entityId: undefined, projectId: undefined }),
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a href="/projects" className={className}>
      {children}
    </a>
  ),
}))

const { BudgetPanel } = await import('./budget-panel')

const ID = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`

function homeWith(budget: NonNullable<ProjectsHome['executive']>['budget']): ProjectsHome {
  return {
    hasProjects: true,
    pm: null,
    executive: {
      completion: { percent: '43.00', active: 4, behind: 1, weightedBy: 'budget' },
      attention: { items: [], total: 0 },
      budget,
    },
  } as unknown as ProjectsHome
}

function renderWith(home: ProjectsHome) {
  const client = new QueryClient()
  client.setQueryData(projectsHomeQuery('executive', undefined, undefined).queryKey, home)
  return render(
    <QueryClientProvider client={client}>
      <BudgetPanel />
    </QueryClientProvider>,
  )
}

describe('Budget variance', () => {
  it('lists each budget with what is spent and "Revised from", and says where spending comes from', () => {
    renderWith(
      homeWith({
        items: [
          {
            projectId: ID(1),
            name: 'Victoria Gardens Phase 2',
            budget: '3100000000.00',
            originalTotal: '3050000000.00',
            spent: '0.00',
            overBy: null,
          },
          {
            projectId: ID(2),
            name: 'Parkview Residences',
            budget: '1600000000.00',
            originalTotal: '1600000000.00',
            spent: '0.00',
            overBy: null,
          },
        ],
        total: 2,
        costsFrom: 'none',
      }),
    )
    const panel = screen.getByRole('region', { name: 'Budget variance' })
    expect(panel).toHaveTextContent('₦0 of ₦3,100,000,000 spent · Revised from ₦3,050,000,000')
    expect(panel).toHaveTextContent('₦0 of ₦1,600,000,000 spent')
    expect(panel).not.toHaveTextContent('Revised from ₦1,600,000,000')
    expect(panel).toHaveTextContent(
      'Spending shows once purchase orders and deliveries are recorded.',
    )
  })

  it('shows an overrun in rose words, never colour alone', () => {
    const row = budgetRow({
      projectId: ID(1),
      name: 'Victoria Gardens Phase 2',
      budget: '550000000.00',
      originalTotal: null,
      spent: '578000000.00',
      overBy: '28000000.00',
    })
    expect(row.over).toBe('₦28,000,000 over')
    expect(row.width).toBe(100)
  })

  it('invites a first BoQ when no project has one', () => {
    renderWith(homeWith({ items: [], total: 0, costsFrom: 'none' }))
    expect(
      screen.getByText("No budgets yet. Add a project's BoQ to see its budget here."),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Go to Projects' })).toBeVisible()
  })

  it('shows nothing without BoQ and budget', () => {
    const { container } = renderWith(homeWith(null))
    expect(container).toBeEmptyDOMElement()
  })
})
