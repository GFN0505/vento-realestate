import { ORPCError } from '@orpc/client'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { boqItem, costId } from './boq.fixture'
import { restore } from './item-changes'

const api = vi.hoisted(() => ({ addItem: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { boq: api } },
}))

const conflict = (reason: string) =>
  new ORPCError('CONFLICT', { message: reason, data: { reason } })

const item = boqItem({ area: { id: costId(4), name: 'Block D' } })
const removed = {
  projectId: costId(1),
  phaseId: item.phaseId,
  description: item.description,
  specification: null,
  unit: 'bag',
  quantity: '18400.000',
  rate: '8600.00',
  materialId: costId(600),
  areaId: costId(4),
  itemRef: null,
  section: null,
}

beforeEach(() => vi.clearAllMocks())

const undo = () => restore(new QueryClient(), costId(1), item, removed)

describe('Undo of a removed BoQ item', () => {
  it('adds it back as it was when nothing changed meanwhile', async () => {
    api.addItem.mockResolvedValue({})
    await undo()
    expect(api.addItem).toHaveBeenCalledTimes(1)
    expect(toasts.success).toHaveBeenCalledWith('Item restored')
  })

  it('brings it back without its material once that was archived, and says so', async () => {
    api.addItem.mockRejectedValueOnce(conflict('material_archived')).mockResolvedValueOnce({})
    await undo()
    expect(api.addItem).toHaveBeenCalledTimes(2)
    expect(api.addItem).toHaveBeenLastCalledWith({ ...removed, materialId: null })
    expect(toasts.success).toHaveBeenCalledWith(
      "Item restored without Cement 42.5R: it's archived.",
    )
  })

  it('brings it back without its area once that was removed', async () => {
    api.addItem.mockRejectedValueOnce(conflict('area_archived')).mockResolvedValueOnce({})
    await undo()
    expect(api.addItem).toHaveBeenLastCalledWith({ ...removed, areaId: null })
    expect(toasts.success).toHaveBeenCalledWith(
      'Item restored without Block D: that area was removed.',
    )
  })

  it('drops both when both went', async () => {
    api.addItem
      .mockRejectedValueOnce(conflict('material_archived'))
      .mockRejectedValueOnce(conflict('area_archived'))
      .mockResolvedValueOnce({})
    await undo()
    expect(api.addItem).toHaveBeenCalledTimes(3)
    expect(api.addItem).toHaveBeenLastCalledWith({ ...removed, materialId: null, areaId: null })
    expect(toasts.success).toHaveBeenCalledWith('Item restored without Cement 42.5R or Block D.')
  })

  it('says why when its phase is gone, without guessing at the area', async () => {
    api.addItem.mockRejectedValue(
      new ORPCError('NOT_FOUND', { message: "That phase isn't on this project." }),
    )
    await undo()
    expect(api.addItem.mock.calls.length).toBeLessThanOrEqual(2)
    expect(toasts.success).not.toHaveBeenCalled()
    expect(toasts.error).toHaveBeenCalled()
  })
})
