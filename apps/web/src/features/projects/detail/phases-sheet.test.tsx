import { ORPCError } from '@orpc/client'
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { DetailSheets } from './detail-sheets'
import { milestone, need, phase, projectFixture } from './project.fixture'

const api = vi.hoisted(() => ({ set: vi.fn() }))
const getProject = vi.hoisted(() => vi.fn())
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
// No router here: nothing navigates, so the leave guard never has anything to hold.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { phases: api, get: getProject } },
}))

beforeEach(() => {
  vi.clearAllMocks()
})

function renderSheet(project: ProjectDetail) {
  renderWithMe(
    <DetailSheets project={project} sheet="phases" milestoneId={undefined} onClose={vi.fn()} />,
    testMe('project_manager'),
  )
}

/** A project still in planning: every phase present at 0%, no milestones, no dates yet. */
const planning = () =>
  projectFixture({
    status: 'planning',
    plannedStartOn: '2026-01-05',
    plannedHandoverOn: '2027-06-30',
    milestones: [],
    phases: [
      phase(1, { phase: 'site_prep' }),
      phase(2, { phase: 'substructure' }),
      phase(3, { phase: 'superstructure' }),
      phase(4, { phase: 'roofing' }),
      phase(5, { phase: 'mep' }),
      phase(6, { phase: 'finishing' }),
      phase(7, { phase: 'external_works' }),
      phase(8, { phase: 'handover' }),
    ],
  })

const save = () => screen.getByRole('button', { name: 'Save phases' })

describe('Edit phases', () => {
  it('keeps a phase with work or milestones, saying why', () => {
    const roofing = need(projectFixture().phases[2])
    renderSheet(projectFixture({ milestones: [milestone(1, { phaseId: roofing.id })] }))

    expect(screen.getByRole('checkbox', { name: 'Site preparation' })).toBeDisabled()
    expect(
      screen.getByText('Site preparation is 100% done. Set it back to 0% before removing it.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Roofing has milestones. Move them first.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Roofing' })).toBeDisabled()
    // Removed phases can come back.
    expect(screen.getByRole('checkbox', { name: 'Substructure' })).toBeEnabled()
    expect(
      screen.getByText("Planned dates can't change once construction starts."),
    ).toBeInTheDocument()
    // The baseline reads as text: nothing for the keyboard to stop on.
    expect(screen.queryByLabelText('Roofing planned start')).not.toBeInTheDocument()
    expect(screen.getByText('1 Feb 2027')).toBeInTheDocument()
  })

  it('labels each phase’s dates Start and End while planning', () => {
    renderSheet(planning())

    expect(screen.getAllByText('Start')).toHaveLength(8)
    expect(screen.getAllByText('End')).toHaveLength(8)
  })

  it('after someone else changed the phases, Check the latest keeps only this change', async () => {
    const project = planning()
    // Someone took Handover out meanwhile; this person takes External works out.
    const latest = { ...project, planVersion: 8, phases: project.phases.slice(0, 7) }
    api.set
      .mockRejectedValueOnce(
        new ORPCError('CONFLICT', {
          message: 'Kunle Ojo changed the plan a moment ago. Check the latest, then save again.',
          data: { reason: 'stale' },
        }),
      )
      .mockResolvedValueOnce(latest)
    getProject.mockResolvedValue(latest)
    renderSheet(project)

    await userEvent.click(screen.getByRole('checkbox', { name: 'External works' }))
    await userEvent.click(save())
    await userEvent.click(await screen.findByRole('button', { name: 'Check the latest' }))
    await userEvent.click(save())

    const sent = api.set.mock.lastCall?.[0]
    expect(sent.expectedPlanVersion).toBe(8)
    expect(sent.phases.map((p: { phase: string }) => p.phase)).not.toContain('handover')
    expect(sent.phases.map((p: { phase: string }) => p.phase)).not.toContain('external_works')
  })

  it('suggests dates across the project and saves the phases left in', async () => {
    const project = planning()
    api.set.mockResolvedValue(project)
    renderSheet(project)

    await userEvent.click(screen.getByRole('checkbox', { name: 'External works' }))
    await userEvent.click(screen.getByRole('button', { name: 'Suggest dates' }))
    expect(screen.getByLabelText('Site preparation planned start')).toHaveValue('2026-01-05')
    expect(screen.getByLabelText('Handover planned end')).toHaveValue('2027-06-30')
    await userEvent.click(save())

    const sent = api.set.mock.calls[0]?.[0]
    expect(sent).toMatchObject({ projectId: project.id, expectedPlanVersion: 7 })
    expect(sent.phases.map((p: { phase: string }) => p.phase)).toEqual([
      'site_prep',
      'substructure',
      'superstructure',
      'roofing',
      'mep',
      'finishing',
      'handover',
    ])
    expect(toasts.success).toHaveBeenCalledWith('Phases saved')
  })

  it('refuses an end before the start, in place', () => {
    renderSheet(planning())

    // As the phone's date picker does: the whole date at once.
    fireEvent.change(screen.getByLabelText('Roofing planned start'), {
      target: { value: '2026-09-01' },
    })
    fireEvent.change(screen.getByLabelText('Roofing planned end'), {
      target: { value: '2026-08-01' },
    })

    expect(screen.getByRole('alert')).toHaveTextContent('Enter an end date on or after the start')
    expect(save()).toBeDisabled()
    expect(api.set).not.toHaveBeenCalled()
  })
})
