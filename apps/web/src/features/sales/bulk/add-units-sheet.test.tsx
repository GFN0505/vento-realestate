import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { gridFixture, IDS } from '../sales.fixture'
import { gridQuery, unitTypesQuery } from '../units/units-queries'
import { AddUnitsSheet } from './add-units-sheet'

const api = vi.hoisted(() => ({ preview: vi.fn(), bulkCreate: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  useSearch: () => undefined,
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { units: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const preview = {
  items: [
    {
      number: 'A-01',
      blockName: 'Block A',
      typeName: '3-bed terrace',
      sizeSqm: '180.00',
      listPrice: null,
      result: 'new' as const,
    },
    {
      number: 'A-02',
      blockName: 'Block A',
      typeName: '3-bed terrace',
      sizeSqm: '180.00',
      listPrice: null,
      result: 'exists' as const,
    },
  ],
  newCount: 1,
  existsCount: 1,
  totalSqm: '180.00',
  totalValue: '0.00',
  newBlocks: [],
}

function renderSheet() {
  const onClose = vi.fn()
  renderWithMe(
    <AddUnitsSheet open projectId={IDS.project} onProject={vi.fn()} onClose={onClose} />,
    testMe('sales'),
    undefined,
    (qc) => {
      qc.setQueryData(gridQuery(IDS.project).queryKey, gridFixture())
      qc.setQueryData(unitTypesQuery(IDS.project).queryKey, {
        items: [{ ...gridFixture().types[0], unitCount: 3 }],
        page: 1,
        pageSize: 30,
        total: 1,
      } as never)
    },
  )
  return { onClose }
}

describe('Add units', () => {
  it('asks for the first number before any request', async () => {
    renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(await screen.findByText('Enter the first unit number, like A-01')).toBeVisible()
    expect(api.preview).not.toHaveBeenCalled()
  })

  it('adds a type inline with New type', async () => {
    renderSheet()
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'New type…')
    expect(screen.getByLabelText('New type name')).toBeVisible()
    expect(screen.getByLabelText('Bedrooms')).toBeVisible()
  })

  it('previews, marks clashes Exists · skipped, then creates the new ones', async () => {
    api.preview.mockResolvedValue(preview)
    api.bulkCreate.mockResolvedValue({ created: 1, skipped: ['A-02'], projectUnits: 5 })
    const { onClose } = renderSheet()
    await userEvent.type(screen.getByLabelText('From'), 'A-01')
    await userEvent.type(screen.getByLabelText('To'), 'A-02')
    await userEvent.selectOptions(screen.getByLabelText('Type'), '3-bed terrace')
    expect(screen.getByText('Nothing is created until you confirm.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    await waitFor(() =>
      expect(api.preview).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: IDS.project,
          rows: [expect.objectContaining({ from: 'A-01', to: 'A-02', typeId: IDS.terrace })],
        }),
      ),
    )
    expect(await screen.findByText('1 unit will be created')).toBeVisible()
    // Two layouts (columns and phone cards); jsdom shows both.
    expect(screen.getAllByText('Exists · skipped')[0]).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Create 1 unit' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toasts.success).toHaveBeenCalledWith(
      '1 unit added to Victoria Gardens Phase 2 · 1 skipped',
      expect.anything(),
    )
  })

  it('keeps the rows when going back from the preview', async () => {
    api.preview.mockResolvedValue(preview)
    renderSheet()
    await userEvent.type(screen.getByLabelText('From'), 'A-01')
    await userEvent.selectOptions(screen.getByLabelText('Type'), '3-bed terrace')
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }))
    expect(screen.getByLabelText('From')).toHaveValue('A-01')
  })
})
