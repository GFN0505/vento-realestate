import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me, ParcelDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { parcelFixture } from './parcel.fixture'
import { ParcelMenu, type ParcelMenuActions } from './parcel-menu'
import { useStartProject } from './use-start-project'

const navigate = vi.hoisted(() => vi.fn(async () => {}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
}))

beforeEach(() => vi.clearAllMocks())

const withProjects = (me: Me): Me => ({
  ...me,
  features: [
    { key: 'land', earlyAccess: false },
    { key: 'projects', earlyAccess: false },
  ],
})

const NONE: ParcelMenuActions = {
  upload: null,
  editParcel: null,
  editStages: null,
  addEncumbrance: null,
  boundary: null,
  startProject: null,
  archive: null,
  archiveBlocked: null,
}

/** The parcel's ⋯ menu, open, with only Start a project wired from the hook. */
function Menu({ parcel }: { parcel: ParcelDetail }) {
  const startProject = useStartProject(parcel)
  return <ParcelMenu defaultOpen autoFocus={false} actions={{ ...NONE, startProject }} />
}

describe('Start a project on this parcel', () => {
  it('opens New project with the parcel, for someone who can create projects', async () => {
    const parcel = parcelFixture()
    renderWithMe(<Menu parcel={parcel} />, withProjects(testMe('project_manager')))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Start a project on this parcel' }))
    expect(navigate).toHaveBeenCalledOnce()
    const [{ to, search }] = navigate.mock.calls[0] as unknown as [
      { to: string; search: (prev: object) => object },
    ]
    expect(to).toBe('/projects')
    expect(search({ entity: 'e1', tab: 'documents' })).toEqual({
      entity: 'e1',
      sheet: 'new',
      parcel: parcel.id,
    })
  })

  it("isn't offered without Projects create", () => {
    renderWithMe(<Menu parcel={parcelFixture()} />, withProjects(testMe('viewer')))
    expect(screen.queryByRole('menuitem', { name: /Start a project/ })).not.toBeInTheDocument()
  })

  it("isn't offered when the organization doesn't have Projects", () => {
    renderWithMe(<Menu parcel={parcelFixture()} />, testMe('project_manager'))
    expect(screen.queryByRole('menuitem', { name: /Start a project/ })).not.toBeInTheDocument()
  })

  it("isn't offered on an archived parcel, which can't be linked", () => {
    const parcel = parcelFixture({ readOnly: 'archived', archivedAt: '2026-11-01T10:00:00.000Z' })
    renderWithMe(<Menu parcel={parcel} />, withProjects(testMe('owner')))
    expect(screen.queryByRole('menuitem', { name: /Start a project/ })).not.toBeInTheDocument()
  })
})
