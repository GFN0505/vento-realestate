import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Entity, EntityArchivePreview } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { useArchiveCompany } from './use-archive-company'

const api = vi.hoisted(() => ({ archive: vi.fn(), archivePreview: vi.fn(), restore: vi.fn() }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { entities: api },
}))
vi.mock('@vento/ui/lib/connection', async (importOriginal) => {
  const real = await importOriginal<typeof import('@vento/ui/lib/connection')>()
  return { ...real, connection: { ...real.connection, isOnline: () => true } }
})

const parkview: Entity = {
  id: '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f',
  name: 'Parkview Estates Ltd',
  type: 'spv',
  rcNumber: null,
  tin: null,
  vatRegistered: false,
  baseCurrency: 'NGN',
  status: 'active',
  archivedAt: null,
  archivedByName: null,
  createdAt: '2026-11-01T09:00:00.000Z',
  updatedAt: '2026-11-01T09:00:00.000Z',
}

const preview = (overrides: Partial<EntityArchivePreview> = {}): EntityArchivePreview => ({
  isLastActive: false,
  members: { count: 0, names: [] },
  encumberedParcels: 0,
  ...overrides,
})

function Harness() {
  const actions = useArchiveCompany()
  return (
    <>
      <button type="button" onClick={() => void actions.archive(parkview)}>
        Archive
      </button>
      {actions.confirm && <p>Confirm archiving</p>}
    </>
  )
}

beforeEach(() => vi.clearAllMocks())

describe('archiving a company', () => {
  it('refuses before any confirm when its parcels have an active encumbrance', async () => {
    api.archivePreview.mockResolvedValue(
      preview({ encumberedParcels: 2, members: { count: 1, names: ['Tunde Ola'] } }),
    )
    renderWithMe(<Harness />, testMe('owner'))

    await userEvent.click(screen.getByRole('button', { name: 'Archive' }))

    expect(toast).toHaveBeenCalledWith(
      '2 parcels in Parkview Estates Ltd have an active encumbrance. Clear them first.',
    )
    expect(screen.queryByText('Confirm archiving')).not.toBeInTheDocument()
    expect(api.archive).not.toHaveBeenCalled()
  })

  it('archives at once with Undo when nothing stands in the way', async () => {
    api.archivePreview.mockResolvedValue(preview())
    api.archive.mockResolvedValue({ ...parkview, status: 'archived' })
    renderWithMe(<Harness />, testMe('owner'))

    await act(() => userEvent.click(screen.getByRole('button', { name: 'Archive' })))

    expect(api.archive).toHaveBeenCalledWith({ id: parkview.id })
    expect(toast.success).toHaveBeenCalledWith(
      'Parkview Estates Ltd archived',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
    )
  })
})
