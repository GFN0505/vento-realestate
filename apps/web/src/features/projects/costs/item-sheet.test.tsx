import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { projectFixture } from '../detail/project.fixture'
import { boqItem, boqSummary, costId } from './boq.fixture'
import { boqListQuery } from './costs-queries'
import { ItemSheet } from './item-sheet'

const api = vi.hoisted(() => ({ addItem: vi.fn(), updateItem: vi.fn(), removeItem: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { boq: api, materials: { create: vi.fn() } } },
}))

beforeEach(() => vi.clearAllMocks())

const project = projectFixture()
const list = { projectId: project.id, page: 1 }
const superstructure = project.phases[1]?.id ?? ''

function renderSheet(item: string) {
  const onClose = vi.fn()
  renderWithMe(
    <ItemSheet
      project={project}
      item={item}
      defaultPhaseId={undefined}
      canEdit
      onClose={onClose}
    />,
    testMe('project_manager'),
    undefined,
    (qc) =>
      qc.setQueryData(boqListQuery(list).queryKey, {
        items: [boqItem({ phaseId: superstructure })],
        page: 1,
        pageSize: 50,
        total: 1,
        summary: boqSummary(),
      }),
  )
  return { onClose }
}

const saved = { item: boqItem(), summary: boqSummary() }

describe('BoQ item sheet', () => {
  it('works out the amount as you type, and says what each blank field needs', async () => {
    renderSheet('new')

    await userEvent.type(screen.getByLabelText('Quantity'), '18,400')
    await userEvent.type(screen.getByLabelText('Rate'), '8600')
    expect(screen.getByText('18,400 × ₦8,600 = ₦158,240,000')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Save item' }))

    expect(await screen.findByText('Describe the item in at least 2 characters')).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveFocus())
    expect(api.addItem).not.toHaveBeenCalled()
  })

  it('Save and add another keeps the phase and bill section and starts a fresh item', async () => {
    api.addItem.mockResolvedValue(saved)
    renderSheet('new')

    expect(screen.getByLabelText('Phase')).toHaveDisplayValue('Superstructure')
    await userEvent.type(screen.getByLabelText('Description'), 'Formwork to slabs')
    await userEvent.type(screen.getByLabelText('Unit'), 'm²')
    await userEvent.type(screen.getByLabelText('Quantity'), '6000')
    await userEvent.type(screen.getByLabelText('Rate per m²'), '9500')
    await userEvent.click(screen.getByRole('button', { name: 'Item ref and bill section' }))
    await userEvent.type(screen.getByLabelText('Bill section'), 'Bill No. 3: Frame')
    await userEvent.click(screen.getByRole('button', { name: 'Save and add another' }))

    expect(api.addItem).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: project.id,
        phaseId: superstructure,
        description: 'Formwork to slabs',
        quantity: '6000.000',
        rate: '9500.00',
        section: 'Bill No. 3: Frame',
      }),
    )
    expect(toasts.success).toHaveBeenCalledWith('Item added')
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue(''))
    expect(screen.getByLabelText('Bill section')).toHaveValue('Bill No. 3: Frame')
    expect(screen.getByLabelText('Phase')).toHaveDisplayValue('Superstructure')
  })

  it('sends only what changed, and keeps the input when someone saved first', async () => {
    api.updateItem.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Kunle Ojo changed this item a moment ago. Check the latest, then save again.',
        data: { reason: 'stale', changedByName: 'Kunle Ojo' },
      }),
    )
    const { onClose } = renderSheet(costId(500))

    const rate = await screen.findByLabelText('Rate per bag')
    await userEvent.clear(rate)
    await userEvent.type(rate, '9000')
    await userEvent.click(screen.getByRole('button', { name: 'Save item' }))

    expect(api.updateItem).toHaveBeenCalledWith({
      id: costId(500),
      expectedVersion: 2,
      quantity: '18400.000',
      rate: '9000.00',
    })
    expect(await screen.findByText(/Kunle Ojo changed this item a moment ago/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Check the latest' })).toBeVisible()
    expect(screen.getByLabelText('Rate per bag')).toHaveValue('9,000')
    expect(onClose).not.toHaveBeenCalled()
  })
})
