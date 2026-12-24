import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { unitFixture } from '../sales.fixture'
import { unitQuery } from '../units/units-queries'
import { UnitSheet } from './unit-sheet'

const api = vi.hoisted(() => ({ setReleased: vi.fn(), archive: vi.fn(), restore: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { units: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

function renderSheet(unit = unitFixture(), role: 'sales' | 'viewer' = 'sales') {
  const onEdit = vi.fn()
  renderWithMe(
    <UnitSheet unitId={unit.id} onClose={vi.fn()} onEdit={onEdit} />,
    testMe(role),
    undefined,
    (qc) => qc.setQueryData(unitQuery(unit.id).queryKey, unit),
  )
  return { onEdit }
}

describe('the unit sheet', () => {
  it('shows the unit, its list price, and Hold back, Edit and Open unit for an available unit', () => {
    renderSheet()
    expect(screen.getByRole('heading', { name: 'Unit A-14' })).toBeVisible()
    expect(screen.getByText('3-bed terrace · 180 m² · Block A')).toBeVisible()
    expect(screen.getByText('₦85,000,000.00')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Hold back' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'More actions' })).toBeVisible()
    expect(screen.getByText('Open unit')).toBeVisible()
  })

  it('offers Release for sale on a unit held back', () => {
    renderSheet(unitFixture({ status: 'not_released' }))
    expect(screen.getByRole('button', { name: 'Release for sale' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Hold back' })).toBeNull()
  })

  it('says why a sold unit can’t be held back, and shows no action the role lacks', () => {
    renderSheet(
      unitFixture({
        status: 'subscribed',
        can: { edit: false, release: false, holdBack: false, archive: false, restore: false },
        refusals: { holdBack: 'A-14 has a sale. Only available units can be held back.' },
      }),
    )
    expect(
      screen.getByText('A-14 has a sale. Only available units can be held back.'),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Hold back' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
  })

  it('says what blocks a sale, and when there’s no price', () => {
    renderSheet(
      unitFixture({
        blocked: true,
        listPrice: null,
        priceSource: null,
        block: {
          encumbranceType: 'caveat',
          parcelId: null,
          parcelName: 'Plot 22',
          reference: null,
        },
      }),
    )
    expect(
      screen.getByText("Blocked · caveat on Plot 22. New sales are refused until it's cleared."),
    ).toBeVisible()
    expect(screen.getByText('No price on Phase 2 prices')).toBeVisible()
  })

  it('holds a unit back at once, with Undo', async () => {
    const unit = unitFixture()
    api.setReleased.mockResolvedValue({ changed: [unit.id], unchanged: [], refused: [] })
    renderSheet(unit)
    await userEvent.click(screen.getByRole('button', { name: 'Hold back' }))
    await waitFor(() =>
      expect(api.setReleased).toHaveBeenCalledWith({ ids: [unit.id], released: false }),
    )
    expect(toasts.success).toHaveBeenCalledWith(
      'A-14 held back',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
    )
  })

  it('opens Edit unit', async () => {
    const { onEdit } = renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onEdit).toHaveBeenCalledWith(unitFixture().id)
  })
})
