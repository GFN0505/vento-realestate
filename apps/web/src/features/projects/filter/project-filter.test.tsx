import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { client } from '@/lib/orpc'
import { renderWithMe } from '@/test/render-with-me'
import { projectFixture } from '../detail/project.fixture'
import { projectOptionsQuery, projectQuery } from '../projects-queries'
import { PROJECT_NOT_AVAILABLE } from './current-project'
import { ProjectFilter } from './project-filter'

/** A row of `projects.options`, as the shared contract types it. */
type ProjectOption = Awaited<ReturnType<typeof client.projects.options>>['items'][number]
type Search = Record<string, unknown>
type NavigateArgs = { to: string; search: (prev: Search) => Search; replace?: boolean }

const router = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  /** The project page's match, when the test is on one. */
  page: null as null | { projectId: string; tab?: 'activity' },
  navigate: vi.fn(),
}))
const toasts = vi.hoisted(() => vi.fn())

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => router.navigate,
  useSearch: ({ select }: { select: (s: Search) => unknown }) => select(router.search),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({
      matches: router.page
        ? [
            {
              routeId: '/_app/_shell/projects/$projectId',
              params: { projectId: router.page.projectId },
              search: { tab: router.page.tab },
            },
          ]
        : [],
    }),
}))

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`
const option = (n: number, name: string): ProjectOption => ({
  id: id(n),
  name,
  entityId: id(90),
  status: 'in_construction',
})
const VICTORIA = option(1, 'Victoria Gardens Phase 2')
const LEKKI = option(2, 'Lekki Pearl Court')
const PROJECTS = [{ key: 'projects' as const, earlyAccess: false }]
const ORG = { id: 'org-a', name: 'Lekki Partners Ltd', internal: false }
const WITH_SALES = [...PROJECTS, { key: 'sales' as const, earlyAccess: false }]

function renderFilter(
  options: ProjectOption[],
  role: 'owner' | 'sales' = 'owner',
  total = options.length,
  /** A project looked up on its own (past the options' cap). */
  looked?: ProjectDetail,
) {
  // Sales' own four numbers fill its Home once Sales is there (internal: it isn't built yet),
  // so that Home has no project parts.
  const me =
    role === 'sales'
      ? testMe(role, { features: WITH_SALES, organization: { ...ORG, internal: true } })
      : testMe(role, { features: PROJECTS })
  renderWithMe(<ProjectFilter compact={false} sync />, me, undefined, (qc) => {
    qc.setQueryData(projectOptionsQuery(undefined).queryKey, {
      items: options,
      page: 1,
      pageSize: 100,
      total,
    })
    if (looked) qc.setQueryData(projectQuery(looked.id).queryKey, looked)
  })
}

/** What the last navigation did to an address. */
const lastNavigation = (prev: Search = {}) => {
  const args = router.navigate.mock.lastCall?.[0] as NavigateArgs | undefined
  return args && { ...args, search: args.search(prev) }
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  router.search = {}
  router.page = null
})

describe('Project filter', () => {
  it('filters Home by one project and remembers it on this device', async () => {
    renderFilter([VICTORIA, LEKKI])
    const select = screen.getByRole('combobox', { name: 'Project' })
    expect(select).toHaveValue('')

    await userEvent.selectOptions(select, 'Lekki Pearl Court')

    expect(lastNavigation({ entity: id(90) })).toMatchObject({
      to: '.',
      search: { entity: id(90), project: LEKKI.id },
    })
    expect(localStorage.getItem('vento-project:org-a')).toBe(LEKKI.id)
  })

  it('brings back the last project chosen when Home opens without one', () => {
    localStorage.setItem('vento-project:org-a', VICTORIA.id)

    renderFilter([VICTORIA, LEKKI])

    expect(lastNavigation()).toMatchObject({
      search: { project: VICTORIA.id },
      replace: true,
    })
  })

  it('drops a project that isn’t available, with one calm message', async () => {
    router.search = { project: id(7) }

    renderFilter([VICTORIA])

    await waitFor(() => expect(toasts).toHaveBeenCalledWith(PROJECT_NOT_AVAILABLE))
    expect(lastNavigation({ project: id(7) })).toMatchObject({
      search: { project: undefined },
      replace: true,
    })
  })

  it('stays out of the way while the organization has no projects', () => {
    renderFilter([])

    expect(screen.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument()
  })

  it('stays out of the way on a Home without project parts', () => {
    renderFilter([VICTORIA], 'sales')

    expect(screen.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument()
  })

  it('on a project’s page shows that project, and another opens on the same tab', async () => {
    router.page = { projectId: VICTORIA.id, tab: 'activity' }
    renderFilter([VICTORIA, LEKKI])
    const select = screen.getByRole('combobox', { name: 'Project' })
    expect(select).toHaveValue(VICTORIA.id)

    await userEvent.selectOptions(select, 'Lekki Pearl Court')

    expect(lastNavigation({ entity: id(90), sheet: 'progress' })).toMatchObject({
      to: '/projects/$projectId',
      search: { entity: id(90), tab: 'activity' },
    })
    expect(router.navigate.mock.lastCall?.[0]).toMatchObject({ params: { projectId: LEKKI.id } })
  })

  it('names an archived project shown on its own page', () => {
    router.page = { projectId: id(5) }
    renderWithMe(
      <ProjectFilter compact={false} sync />,
      testMe('owner', { features: PROJECTS }),
      undefined,
      (qc) => {
        qc.setQueryData(projectOptionsQuery(undefined).queryKey, {
          items: [VICTORIA],
          page: 1,
          pageSize: 100,
          total: 1,
        })
        qc.setQueryData(projectQuery(id(5)).queryKey, { name: 'Ajah Terraces' } as never)
      },
    )

    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveDisplayValue('Ajah Terraces')
  })

  it('keeps a project past the first 100 options once it checks out', async () => {
    const far = projectFixture({ id: id(150), name: 'Ikoyi Towers' })
    router.search = { project: far.id }

    renderFilter([VICTORIA, LEKKI], 'owner', 150, far)

    expect(await screen.findByRole('combobox', { name: 'Project' })).toHaveValue(far.id)
    expect(screen.getByRole('option', { name: 'Ikoyi Towers' })).toBeInTheDocument()
    expect(toasts).not.toHaveBeenCalled()
  })

  it('drops a project past the cap that doesn’t check out', async () => {
    // Nothing answers the lookup here, so it fails as a missing project would.
    router.search = { project: id(151) }

    renderFilter([VICTORIA, LEKKI], 'owner', 150)

    await waitFor(() => expect(toasts).toHaveBeenCalledWith(PROJECT_NOT_AVAILABLE))
  })

  it('toasts once when both top-bar copies are on the page', async () => {
    router.search = { project: id(7) }

    renderWithMe(
      <>
        <ProjectFilter compact={false} sync />
        <ProjectFilter compact />
      </>,
      testMe('owner', { features: PROJECTS }),
      undefined,
      (qc) =>
        qc.setQueryData(projectOptionsQuery(undefined).queryKey, {
          items: [VICTORIA],
          page: 1,
          pageSize: 100,
          total: 1,
        }),
    )

    await waitFor(() => expect(toasts).toHaveBeenCalledWith(PROJECT_NOT_AVAILABLE))
    expect(toasts).toHaveBeenCalledTimes(1)
  })

  it('reads All projects on the page of a project that didn’t load', () => {
    router.page = { projectId: id(9) }

    renderFilter([VICTORIA])

    const select = screen.getByRole('combobox', { name: 'Project' })
    expect(select).toHaveValue('')
    expect(screen.queryByRole('option', { name: 'This project' })).not.toBeInTheDocument()
  })

  it('shows a member limited to one project their project as a fixed label', () => {
    const base = testMe('project_manager', { features: PROJECTS })
    const me = base.member
      ? { ...base, member: { ...base.member, projectIds: [VICTORIA.id] } }
      : base
    renderWithMe(<ProjectFilter compact={false} sync />, me, undefined, (qc) =>
      qc.setQueryData(projectOptionsQuery(undefined).queryKey, {
        items: [VICTORIA],
        page: 1,
        pageSize: 100,
        total: 1,
      }),
    )

    expect(screen.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument()
    expect(screen.getByText('Victoria Gardens Phase 2')).toBeVisible()
  })

  it('names the page’s archived project for a member limited to it and one other', () => {
    router.page = { projectId: id(5) }
    const base = testMe('project_manager', { features: PROJECTS })
    const me = base.member
      ? { ...base, member: { ...base.member, projectIds: [VICTORIA.id, id(5)] } }
      : base
    renderWithMe(<ProjectFilter compact={false} sync />, me, undefined, (qc) => {
      qc.setQueryData(projectOptionsQuery(undefined).queryKey, {
        items: [VICTORIA],
        page: 1,
        pageSize: 100,
        total: 1,
      })
      qc.setQueryData(projectQuery(id(5)).queryKey, { name: 'Victoria Gardens Phase 3' } as never)
    })

    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveDisplayValue(
      'Victoria Gardens Phase 3',
    )
  })

  it('keeps the menu for a member with one project who isn’t limited to it', () => {
    renderFilter([VICTORIA])

    expect(screen.getByRole('combobox', { name: 'Project' })).toBeInTheDocument()
  })
})
