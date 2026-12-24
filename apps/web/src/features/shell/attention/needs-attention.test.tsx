import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FeatureKey, LandBlocker, ProjectQueueItem } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { HomeSection as NeedsAttention } from './needs-attention'

const api = vi.hoisted(() => ({ land: vi.fn(), projects: vi.fn() }))
const router = vi.hoisted(() => ({ search: {} as Record<string, unknown> }))

type LinkProps = {
  to: string
  params: Record<string, string>
  search: Record<string, string>
  preload?: string
  children: ReactNode
}

vi.mock('@tanstack/react-router', () => ({
  useSearch: ({ select }: { select: (s: Record<string, unknown>) => unknown }) =>
    select(router.search),
  Link: ({ to, params, search, preload: _, ...props }: LinkProps) => {
    const path = to.replace(/\$(\w+)/, (_m, key: string) => params[key] ?? '')
    return <a href={`${path}?${new URLSearchParams(search)}`} {...props} />
  },
}))
// The queries' keys stay real; what the server answers is the test's.
vi.mock('@/features/land/parcels-queries', () => ({
  landBlockersQuery: (entityId?: string) => ({
    queryKey: ['land', 'blockers', entityId],
    queryFn: api.land,
  }),
}))
vi.mock('@/features/projects/projects-queries', () => ({
  projectsHomeQuery: (view: string, entityId?: string, projectId?: string) => ({
    queryKey: ['projects', 'home', view, entityId, projectId],
    queryFn: () => api.projects(projectId),
  }),
}))

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`
const year = todayInLagos().slice(0, 4)

const blocker: LandBlocker = {
  parcelId: id(1),
  parcelName: 'P-0018 Idu family land',
  type: 'caveat',
  reference: null,
  others: 0,
  since: `${year}-01-02`,
}
const late: ProjectQueueItem = {
  kind: 'milestone_late_major',
  projectId: id(2),
  projectName: 'Victoria Gardens Phase 2',
  due: `${year}-01-10`,
  tone: 'rose',
  milestoneId: id(3),
  milestoneName: 'Roof slab · Block C',
  days: 12,
}

const home = (items: ProjectQueueItem[]) => ({
  hasProjects: true,
  pm: null,
  executive: {
    completion: { percent: '46.00', active: 1, behind: 1 },
    attention: { items, total: items.length },
  },
})

const BOTH: FeatureKey[] = ['land', 'projects']

function renderSection(features: FeatureKey[] = BOTH) {
  renderWithMe(
    <NeedsAttention />,
    testMe('owner', { features: features.map((key) => ({ key, earlyAccess: false })) }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  router.search = {}
  api.land.mockResolvedValue({ items: [blocker], total: 1 })
  api.projects.mockResolvedValue(home([late]))
})

describe('Needs attention', () => {
  it('lists blocked parcels and late milestones in one queue, oldest first', async () => {
    renderSection()

    const list = await screen.findByRole('list', { name: 'Needs attention' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((row) => row.querySelector('a')?.textContent)).toEqual([
      'Review',
      'Open project',
    ])
    expect(screen.getByText('2 open')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /^Review: Caveat blocks sales on P-0018 Idu family land/ }),
    ).toHaveAttribute('href', `/land/${id(1)}?tab=encumbrances`)
    expect(
      screen.getByRole('link', { name: /^Open project: Roof slab · Block C · Victoria Gardens/ }),
    ).toHaveAttribute('href', `/projects/${id(2)}?`)
  })

  it('is Projects’ queue alone for an organization without Land & title', async () => {
    renderSection(['projects'])

    expect(await screen.findByText('Roof slab · Block C · Victoria Gardens Phase 2')).toBeVisible()
    expect(screen.queryByText(/blocks sales/)).not.toBeInTheDocument()
    expect(api.land).not.toHaveBeenCalled()
  })

  it('follows the project filter: only the chosen project’s items', async () => {
    router.search = { project: id(2) }

    renderSection()

    expect(await screen.findByText('Roof slab · Block C · Victoria Gardens Phase 2')).toBeVisible()
    expect(api.projects).toHaveBeenCalledWith(id(2))
    expect(api.land).not.toHaveBeenCalled()
    expect(screen.getByText('1 open')).toBeInTheDocument()
  })

  it('says so when nothing needs the owner', async () => {
    api.land.mockResolvedValue({ items: [], total: 0 })
    api.projects.mockResolvedValue(home([]))

    renderSection()

    expect(await screen.findByText('Nothing needs you right now.')).toBeInTheDocument()
  })

  it('says what failed and tries again in place', async () => {
    api.projects.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderSection()

    expect(
      await screen.findByText(
        "Needs attention couldn't load. Check your connection and try again.",
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('list', { name: 'Needs attention' })).toBeInTheDocument()
    expect(api.projects).toHaveBeenCalledTimes(2)
  })
})
