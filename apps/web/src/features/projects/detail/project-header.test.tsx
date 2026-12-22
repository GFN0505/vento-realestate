import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectDetail } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { projectFixture } from './project.fixture'
import { primaryAction, projectAbilities } from './project-abilities'
import { ProjectHeader } from './project-header'

const NO_MENU = {
  edit: null,
  phases: null,
  milestone: null,
  statuses: [],
  onStatus: null,
  archive: null,
  diary: null,
  request: null,
  raisePo: null,
}

function renderHeader(project: ProjectDetail, menu = NO_MENU) {
  const abilities = projectAbilities(project)
  const onPrimary = vi.fn()
  render(
    <ProjectHeader
      project={project}
      abilities={abilities}
      primary={primaryAction(project, abilities)}
      onPrimary={onPrimary}
      onRestore={vi.fn()}
      restoring={false}
      menu={menu}
      onIntent={vi.fn()}
    />,
  )
  return { onPrimary }
}

describe('Project header', () => {
  it('offers Mark approved while the project is in planning', async () => {
    const { onPrimary } = renderHeader(
      projectFixture({
        status: 'planning',
        nextStatuses: [{ status: 'approved', label: 'Mark approved', needsConfirm: false }],
      }),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Mark approved' }))

    expect(onPrimary).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Update progress' })).not.toBeInTheDocument()
  })

  it('offers Start construction once approved', () => {
    renderHeader(
      projectFixture({
        status: 'approved',
        nextStatuses: [
          { status: 'in_construction', label: 'Start construction', needsConfirm: false },
          { status: 'planning', label: 'Back to planning', needsConfirm: false },
        ],
      }),
    )

    expect(screen.getByRole('button', { name: 'Start construction' })).toBeInTheDocument()
  })

  it('offers Update progress during construction', () => {
    renderHeader(projectFixture())

    expect(screen.getByRole('button', { name: 'Update progress' })).toBeInTheDocument()
  })

  it('tells someone who can only look, where the actions would be', () => {
    renderHeader(
      projectFixture({
        can: { edit: false, delete: false, linkParcels: false, changeStatus: false },
      }),
    )

    expect(
      screen.getByText('You can view this project. Ask an owner to change it.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps each part of the subtitle whole, so no line starts with "·"', () => {
    renderHeader(projectFixture())

    expect(screen.getByText('Residential estate ·')).toHaveClass('whitespace-nowrap')
  })
})
