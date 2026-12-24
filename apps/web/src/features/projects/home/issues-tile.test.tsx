import { screen } from '@testing-library/react'
import type { ProjectsHome } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { projectsHomeQuery } from '../projects-queries'
import { IssuesTile } from './issues-tile'

type LinkProps = {
  to: string
  params?: Record<string, string>
  search?: Record<string, string | undefined>
  children: ReactNode
}

vi.mock('@tanstack/react-router', () => ({
  useSearch: () => undefined,
  Link: ({ to, params = {}, search = {}, children }: LinkProps) => {
    const path = to.replace(/\$(\w+)/, (_m, key: string) => params[key] ?? '')
    const query = new URLSearchParams(
      Object.entries(search).flatMap(([k, v]) => (v ? [[k, v]] : [])),
    ).toString()
    return <a href={query ? `${path}?${query}` : path}>{children}</a>
  },
}))

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`

function home(count: number): ProjectsHome {
  const focus = {
    id: id(1),
    name: 'Victoria Gardens Phase 2',
    progressPercent: '46.00',
    plannedPercent: '52.00',
    behind: true,
    daysBehind: 12,
  }
  return {
    hasProjects: true,
    pm: {
      progress: { count, behind: 1, focus },
      queue: { items: [], total: 0 },
      siteQueue: { items: [], total: 0 },
      onSite: null,
      issues: { open: 3, byType: { safety: 1, quality: 2, other: 0 } },
      todayOnSite: [],
      upcoming: [],
    },
  } as unknown as ProjectsHome
}

function renderTile(data: ProjectsHome) {
  renderWithMe(
    <IssuesTile label="Open issues" icon={null} />,
    testMe('project_manager'),
    [],
    (qc) => qc.setQueryData(projectsHomeQuery('pm', undefined, undefined).queryKey, data),
  )
}

describe('the Open issues tile', () => {
  it('opens the one project’s Issues tab when one project is in view', () => {
    renderTile(home(1))

    expect(screen.getByRole('link')).toHaveAttribute('href', `/projects/${id(1)}?tab=issues`)
  })

  it('opens the Site diary on Issues when several projects are in view', () => {
    renderTile(home(4))

    expect(screen.getByRole('link')).toHaveAttribute('href', '/diary?filter=issues')
  })
})
