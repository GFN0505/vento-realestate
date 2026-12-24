import { ORPCError } from '@orpc/client'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { DetailSheets } from './detail-sheets'
import { milestone, need, projectFixture } from './project.fixture'

const getProject = vi.hoisted(() => vi.fn())
const api = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  reopen: vi.fn(),
  markDone: vi.fn(),
}))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
// No router here: nothing navigates, so the leave guard never has anything to hold.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { milestones: api, get: getProject } },
}))

beforeEach(() => {
  vi.clearAllMocks()
})

function renderSheet(project: ProjectDetail, milestoneId?: string) {
  const onClose = vi.fn()
  renderWithMe(
    <DetailSheets
      project={project}
      sheet="milestone"
      milestoneId={milestoneId}
      onClose={onClose}
    />,
    testMe('project_manager'),
  )
  return { onClose }
}

const planning = () => projectFixture({ status: 'planning', milestones: [] })

describe('Milestone sheet', () => {
  it('asks for a name before adding, with the cursor on it', async () => {
    renderSheet(planning())

    await userEvent.click(screen.getByRole('button', { name: 'Add milestone' }))

    expect(
      await screen.findByText('Enter a milestone name of at least 2 characters'),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Milestone')).toHaveFocus())
    expect(api.create).not.toHaveBeenCalled()
  })

  it('adds a milestone in the phase the work is in, without a forecast to fill', async () => {
    const project = planning()
    api.create.mockResolvedValue(project)
    const { onClose } = renderSheet(project)

    expect(screen.getByLabelText('Phase')).toHaveDisplayValue('Superstructure')
    expect(screen.queryByLabelText('Forecast date')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Milestone'), 'Foundation cast · Block A')
    await userEvent.type(screen.getByLabelText('Planned date'), '2026-04-15')
    await userEvent.click(screen.getByRole('button', { name: 'Add milestone' }))

    expect(api.create).toHaveBeenCalledWith({
      projectId: project.id,
      expectedPlanVersion: 7,
      phaseId: need(project.phases[1]).id,
      name: 'Foundation cast · Block A',
      plannedOn: '2026-04-15',
    })
    expect(toasts.success).toHaveBeenCalledWith('Milestone added')
    expect(onClose).toHaveBeenCalled()
  })

  it('holds the planned date once building starts and warns of a forecast after handover', async () => {
    const project = projectFixture()
    const late = need(project.milestones[0])
    api.update.mockResolvedValue(project)
    renderSheet(project, late.id)

    expect(screen.getByRole('dialog', { name: 'Roof slab · Block C' })).toBeInTheDocument()
    expect(screen.getByLabelText('Planned date')).toHaveAttribute('readonly')
    expect(screen.getByText('Move the forecast date instead.')).toBeInTheDocument()
    // As the phone's date picker does: the whole date at once (typing passes through blanks,
    // and a blank forecast shows the planned date).
    fireEvent.change(screen.getByLabelText('Forecast date'), { target: { value: '2027-08-30' } })
    expect(
      screen.getByText('Forecast is after the planned handover (28 Jul 2027)'),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save milestone' }))

    expect(api.update).toHaveBeenCalledWith({
      id: late.id,
      expectedPlanVersion: 7,
      forecastOn: '2027-08-30',
    })
    expect(toasts.success).toHaveBeenCalledWith('Milestone saved')
  })

  it('removes a milestone while planning, after saying what happens', async () => {
    const project = projectFixture({ status: 'planning', milestones: [milestone(1, {})] })
    const target = need(project.milestones[0])
    api.remove.mockResolvedValue(project)
    renderSheet(project, target.id)

    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(
      screen.getByText("It leaves the plan. The project's history keeps a record of it."),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove milestone' }))

    expect(api.remove).toHaveBeenCalledWith({ id: target.id, expectedPlanVersion: 7 })
    expect(toasts.success).toHaveBeenCalledWith('Milestone removed')
  })

  it('reopens a done milestone only with what happened', async () => {
    const done = milestone(1, {
      doneOn: '2026-11-20',
      doneBy: { name: 'Kunle Ojo' },
      status: 'done',
      daysLate: null,
    })
    const project = projectFixture({ milestones: [done] })
    renderSheet(project, done.id)

    expect(screen.getByText('Done 20 Nov 2026 · Kunle Ojo')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save milestone' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reopen milestone' }))

    expect(
      await screen.findByText('Say what happened, e.g. slab failed inspection'),
    ).toBeInTheDocument()
    expect(api.reopen).not.toHaveBeenCalled()
  })

  it('after someone else changed the plan, Check the latest lets the save through', async () => {
    const project = projectFixture()
    const late = need(project.milestones[0])
    // Someone renamed it meanwhile; this person only moves the forecast.
    const latest = projectFixture({
      planVersion: 8,
      milestones: [{ ...late, name: 'Roof slab · Block C (east)' }],
    })
    api.update
      .mockRejectedValueOnce(
        new ORPCError('CONFLICT', {
          message: 'Kunle Ojo changed the plan a moment ago. Check the latest, then save again.',
          data: { reason: 'stale' },
        }),
      )
      .mockResolvedValueOnce(latest)
    getProject.mockResolvedValue(latest)
    renderSheet(project, late.id)

    fireEvent.change(screen.getByLabelText('Forecast date'), { target: { value: '2026-12-02' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save milestone' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Check the latest' }))
    expect(await screen.findByLabelText('Milestone')).toHaveValue('Roof slab · Block C (east)')
    await userEvent.click(screen.getByRole('button', { name: 'Save milestone' }))

    expect(api.update).toHaveBeenLastCalledWith({
      id: late.id,
      expectedPlanVersion: 8,
      forecastOn: '2026-12-02',
    })
  })

  it('refuses a done date after today on the field', async () => {
    const project = projectFixture()
    renderSheet(project, need(project.milestones[0]).id)

    fireEvent.change(screen.getByLabelText('Done on'), { target: { value: '2099-01-01' } })
    await userEvent.click(screen.getByRole('button', { name: 'Mark done' }))

    expect(screen.getByText('Enter a date on or before today.')).toBeInTheDocument()
    expect(api.markDone).not.toHaveBeenCalled()
  })
})
