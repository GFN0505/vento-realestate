import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Entity } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { projectFixture } from '../detail/project.fixture'
import { ProjectSheet } from './project-sheet'

const COMPANY = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }))

// No router here: nothing navigates, so the leave guard never has anything to hold.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: api },
}))
vi.mock('@/features/projects/projects-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/projects/projects-queries')>()),
  projectNameTakenQuery: (name: string) => ({
    queryKey: ['taken', name],
    queryFn: async () => null,
  }),
  managerOptionsQuery: () => ({ queryKey: ['managers'], queryFn: async () => ({ items: [] }) }),
}))
vi.mock('@/features/entity/use-current-entity', () => ({
  useCurrentEntity: () => ({
    entity: null,
    locked: false,
    options: [{ id: COMPANY, name: 'Victoria Gardens Dev. Ltd' } as Entity],
    select: vi.fn(),
  }),
}))

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: query.includes('pointer: fine'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})
beforeEach(() => vi.clearAllMocks())

async function fillDetails() {
  await userEvent.type(screen.getByLabelText('Project name'), 'Victoria Gardens Phase 2')
  await userEvent.selectOptions(screen.getByLabelText('State'), 'Lagos')
  await userEvent.selectOptions(screen.getByLabelText('LGA'), 'Eti-Osa')
  await userEvent.type(screen.getByLabelText('Planned start'), '2026-01-05')
  await userEvent.type(screen.getByLabelText('Planned handover'), '2027-06-30')
}

describe('New project', () => {
  it('goes from details to the eight phases with suggested dates, then creates', async () => {
    api.create.mockResolvedValue(projectFixture())
    const onSaved = vi.fn()
    renderWithMe(
      <ProjectSheet open project={null} onClose={vi.fn()} onSaved={onSaved} />,
      testMe('project_manager'),
    )
    expect(screen.getByText('Step 1 of 2 · Details')).toBeInTheDocument()
    await fillDetails()
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByLabelText('Site preparation planned start')).toHaveValue('2026-01-05')
    await userEvent.click(screen.getByLabelText('External works'))
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    expect(api.create).toHaveBeenCalledOnce()
    const input = api.create.mock.calls[0]?.[0]
    expect(input).toMatchObject({
      name: 'Victoria Gardens Phase 2',
      entityId: COMPANY,
      lga: 'Eti-Osa',
    })
    expect(input.phases).toHaveLength(7)
    expect(onSaved).toHaveBeenCalled()
  })

  it('stays on the details while one needs fixing', async () => {
    renderWithMe(<ProjectSheet open project={null} onClose={vi.fn()} />, testMe('project_manager'))
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      await screen.findByText('Enter a project name of at least 2 characters'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Site preparation planned start')).not.toBeInTheDocument()
    expect(api.create).not.toHaveBeenCalled()
  })
})

describe('Edit project', () => {
  it('is one step and sends only what changed', async () => {
    api.update.mockResolvedValue(projectFixture())
    const project = projectFixture()
    renderWithMe(
      <ProjectSheet open project={project} onClose={vi.fn()} />,
      testMe('project_manager'),
    )
    const name = screen.getByLabelText('Project name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Victoria Gardens Ph 2')
    await userEvent.click(screen.getByRole('button', { name: 'Save project' }))
    expect(api.update).toHaveBeenCalledWith({
      id: project.id,
      expectedVersion: 3,
      name: 'Victoria Gardens Ph 2',
    })
  })
})
