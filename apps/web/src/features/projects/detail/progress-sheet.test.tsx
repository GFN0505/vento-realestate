import { ORPCError } from '@orpc/client'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectDetail } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { DetailSheets } from './detail-sheets'
import { milestone, need, phase, projectFixture } from './project.fixture'

const api = vi.hoisted(() => ({ update: vi.fn(), undo: vi.fn() }))
const getProject = vi.hoisted(() => vi.fn())
const net = vi.hoisted(() => ({ online: true }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
// No router here: nothing navigates, so the leave guard never has anything to hold.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { progress: api, get: getProject } },
}))
vi.mock('@vento/ui/lib/connection', async (importOriginal) => {
  const real = await importOriginal<typeof import('@vento/ui/lib/connection')>()
  return {
    ...real,
    connection: { ...real.connection, isOnline: () => net.online, reportNetworkFailure: () => {} },
    useOnline: () => net.online,
  }
})

beforeEach(() => {
  vi.clearAllMocks()
  net.online = true
})

function renderSheet(project: ProjectDetail = projectFixture()) {
  const onClose = vi.fn()
  renderWithMe(
    <DetailSheets project={project} sheet="progress" milestoneId={undefined} onClose={onClose} />,
    testMe('project_manager'),
  )
  return { onClose }
}

const save = () => screen.getByRole('button', { name: 'Save progress' })
const STALE = new ORPCError('CONFLICT', {
  message: 'Kunle Ojo saved progress a moment ago. Check the latest, then save again.',
  data: { reason: 'stale' },
})
const raise = (label: string) => screen.getByRole('button', { name: `Raise ${label} by 5%` })

describe('Update progress', () => {
  it('shows each phase against where the plan says it should be today', () => {
    renderSheet()

    expect(screen.getByRole('dialog', { name: 'Update progress' })).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'Superstructure · 75% · planned 70% by today' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lower Site preparation by 5%' })).toBeEnabled()
    expect(raise('Site preparation')).toBeDisabled()
    expect(save()).toBeDisabled()
  })

  it('saves only the phase that moved and offers Undo', async () => {
    const project = projectFixture()
    api.update.mockResolvedValue({
      project,
      undo: { saveId: '0193a000-0000-7000-8000-000000000999', until: '2099-01-01T00:00:00Z' },
    })
    const { onClose } = renderSheet(project)

    await userEvent.click(raise('Superstructure'))
    expect(screen.getByText('80%')).toBeInTheDocument()
    await userEvent.click(save())

    expect(api.update).toHaveBeenCalledWith({
      projectId: project.id,
      expectedPlanVersion: 7,
      phases: [{ phaseId: need(project.phases[1]).id, percent: 80 }],
      milestones: [],
    })
    expect(toasts.success).toHaveBeenCalledWith(
      'Progress saved · Superstructure 80%',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('marks a milestone done with today as its date', async () => {
    const project = projectFixture({
      milestones: [milestone(1, { phaseId: need(projectFixture().phases[1]).id })],
    })
    api.update.mockResolvedValue({ project, undo: null })
    renderSheet(project)

    await userEvent.click(screen.getByRole('checkbox', { name: 'Mark done: Roof slab · Block C' }))
    expect(screen.getByLabelText('Done on')).toHaveValue(todayInLagos())
    await userEvent.click(save())

    expect(api.update).toHaveBeenCalledWith(
      expect.objectContaining({
        phases: [],
        milestones: [
          { id: need(project.milestones[0]).id, doneOn: todayInLagos(), evidenceFileIds: [] },
        ],
      }),
    )
  })

  it('keeps the draft and offers Check the latest when someone saved first', async () => {
    api.update.mockRejectedValue(STALE)
    renderSheet()

    await userEvent.click(raise('Superstructure'))
    await userEvent.click(save())

    expect(
      await screen.findByText(
        'Kunle Ojo saved progress a moment ago. Check the latest, then save again.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check the latest' })).toBeInTheDocument()
    expect(screen.getByText('80%')).toBeInTheDocument()
  })

  it('asks before Cancel drops a change, and Keep editing keeps it', async () => {
    const { onClose } = renderSheet()
    await userEvent.click(raise('Superstructure'))

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('alertdialog', { name: 'Discard your changes?' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))

    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText('80%')).toBeInTheDocument()
  })

  it('keeps Save off while offline, with the reason', async () => {
    net.online = false
    renderSheet(projectFixture({ phases: [phase(3, { phase: 'superstructure' })] }))

    await userEvent.click(raise('Superstructure'))

    expect(save()).toBeDisabled()
    expect(
      screen.getByText("You're offline. Changes can be saved when you're back online."),
    ).toBeInTheDocument()
  })

  it('opens on its title, not on the first stepper', async () => {
    renderSheet()

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Update progress' })).toHaveFocus(),
    )
  })

  it('never sends back what someone else saved: Check the latest keeps only this change', async () => {
    const opened = projectFixture()
    const roofing = need(opened.phases[2])
    const superstructure = need(opened.phases[1])
    // Kunle saved Roofing 10% after this sheet opened (plan version 7 → 8).
    const latest = projectFixture({
      planVersion: 8,
      phases: opened.phases.map((p) => (p.id === roofing.id ? { ...p, percentComplete: 10 } : p)),
    })
    api.update.mockRejectedValueOnce(STALE).mockResolvedValueOnce({ project: latest, undo: null })
    getProject.mockResolvedValue(latest)
    renderSheet(opened)

    await userEvent.click(raise('Superstructure'))
    await userEvent.click(save())
    await userEvent.click(await screen.findByRole('button', { name: 'Check the latest' }))

    expect(
      await screen.findByText('Showing the latest. Your changes are still here.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /^Roofing · 10%/ })).toBeInTheDocument()
    expect(screen.getByText('80%')).toBeInTheDocument()
    await userEvent.click(save())

    expect(api.update).toHaveBeenLastCalledWith({
      projectId: opened.id,
      expectedPlanVersion: 8,
      phases: [{ phaseId: superstructure.id, percent: 80 }],
      milestones: [],
    })
  })

  it('refuses a done date after today on the field, keeping the tick', async () => {
    const project = projectFixture({
      milestones: [milestone(1, { phaseId: need(projectFixture().phases[1]).id })],
    })
    renderSheet(project)
    const box = screen.getByRole('checkbox', { name: 'Mark done: Roof slab · Block C' })

    await userEvent.click(box)
    fireEvent.change(screen.getByLabelText('Done on'), { target: { value: '2099-01-01' } })
    await userEvent.click(save())

    expect(screen.getByText('Enter a date on or before today.')).toBeInTheDocument()
    expect(screen.getByLabelText('Done on')).toHaveAttribute('aria-invalid', 'true')
    expect(box).toBeChecked()
    expect(api.update).not.toHaveBeenCalled()
  })
})
