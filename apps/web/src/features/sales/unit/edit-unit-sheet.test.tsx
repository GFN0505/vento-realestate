import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { unitFixture } from '../sales.fixture'
import { unitQuery } from '../units/units-queries'
import { EditUnitSheet } from './edit-unit-sheet'

const api = vi.hoisted(() => ({ update: vi.fn(), get: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { units: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

function renderSheet(unit = unitFixture()) {
  const onClose = vi.fn()
  renderWithMe(
    <EditUnitSheet unitId={unit.id} onClose={onClose} />,
    testMe('sales'),
    undefined,
    (qc) => qc.setQueryData(unitQuery(unit.id).queryKey, unit),
  )
  return { onClose }
}

describe('Edit unit', () => {
  it('sends only what changed, against the version it read', async () => {
    api.update.mockResolvedValue(unitFixture({ number: 'A-15', version: 2 }))
    const { onClose } = renderSheet()
    const number = screen.getByLabelText('Unit number')
    await userEvent.clear(number)
    await userEvent.type(number, 'a-15')
    await userEvent.click(screen.getByRole('button', { name: 'Save unit' }))
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith({
        id: unitFixture().id,
        expectedVersion: 1,
        number: 'a-15',
      }),
    )
    expect(onClose).toHaveBeenCalled()
    expect(toasts.success).toHaveBeenCalledWith('A-15 saved', expect.anything())
  })

  it('puts a taken number beside the field and keeps what was typed', async () => {
    api.update.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'A-02 is already a unit in this project.',
        data: { reason: 'number_taken' },
      }),
    )
    renderSheet()
    const number = screen.getByLabelText('Unit number')
    await userEvent.clear(number)
    await userEvent.type(number, 'A-02')
    await userEvent.click(screen.getByRole('button', { name: 'Save unit' }))
    expect(await screen.findByText('A-02 is already a unit in this project.')).toBeVisible()
    expect(number).toHaveValue('A-02')
  })

  it('keeps a sold unit’s number, block, type and size; only notes change', () => {
    renderSheet(unitFixture({ status: 'subscribed' }))
    expect(screen.getByText('A-14 has a sale, so only its notes can change.')).toBeVisible()
    expect(screen.getByLabelText('Unit number')).toBeDisabled()
    expect(screen.getByLabelText('Size (m²)')).toBeDisabled()
    expect(screen.getByLabelText('Notes')).toBeEnabled()
  })
})
