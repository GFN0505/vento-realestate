import { ORPCError } from '@orpc/client'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { projectFixture } from '../detail/project.fixture'
import { boqItem, boqSummary, costId } from './boq.fixture'
import { boqListQuery } from './costs-queries'
import { ItemSheet } from './item-sheet'

const api = vi.hoisted(() => ({ addItem: vi.fn(), updateItem: vi.fn(), removeItem: vi.fn() }))
const approvals = vi.hoisted(() => ({ preview: vi.fn(), cancel: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ children }: { children: ReactNode }) => <a href="/approvals">{children}</a>,
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { boq: api, materials: { create: vi.fn() } }, approvals },
}))

beforeEach(() => vi.clearAllMocks())

holdNetwork()
// Typing without per-key timers: slow CI runners otherwise spend seconds per field.
let user: UserEvent
beforeEach(() => {
  user = userEvent.setup({ delay: null })
})

// Victoria Gardens Phase 2: the original budget is kept, so money moves wait (decision 0038).
const project = projectFixture({
  costs: {
    budget: '3100000000.00',
    originalTotal: '3050000000.00',
    baselinedAt: '2026-10-01T09:00:00.000Z',
    weightedBy: 'budget',
    unweightedPhases: [],
    committed: '0.00',
    actual: '0.00',
  },
})
const waiting = {
  requestId: costId(900),
  waitingOn: 'Olumide Bankole',
  notice: 'Sent to Olumide Bankole for approval',
}
const needsApproval = {
  needed: true,
  chain: 'Needs approval by Owner or Admin.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

function renderSheet(pending = boqSummary().pending) {
  const onClose = vi.fn()
  renderWithMe(
    <ItemSheet
      project={project}
      item={costId(500)}
      defaultPhaseId={undefined}
      canEdit
      pending={pending}
      onClose={onClose}
    />,
    testMe('project_manager'),
    undefined,
    (qc) =>
      qc.setQueryData(boqListQuery({ projectId: project.id, page: 1 }).queryKey, {
        items: [boqItem()],
        page: 1,
        pageSize: 50,
        total: 1,
        summary: boqSummary(),
      }),
  )
  return { onClose }
}

async function changeRate(value: string) {
  const rate = await screen.findByLabelText('Rate per bag')
  await user.clear(rate)
  await user.type(rate, value)
  await user.click(screen.getByRole('button', { name: 'Save item' }))
}

describe('BoQ item changes after the original budget is kept', () => {
  it('sends a rate change for approval with Why?, and changes nothing until then', async () => {
    approvals.preview.mockResolvedValue(needsApproval)
    api.updateItem.mockResolvedValue({ item: boqItem(), summary: boqSummary(), waiting })
    const { onClose } = renderSheet()

    await changeRate('9800')

    const send = await screen.findByRole('dialog', { name: 'Send for approval' })
    expect(within(send).getByText('Change Cement 42.5R for columns and beams')).toBeVisible()
    expect(within(send).getByText('Rate ₦8,600 → ₦9,800')).toBeVisible()
    expect(within(send).getByText('Needs approval by Owner or Admin.')).toBeVisible()
    expect(approvals.preview).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: 'projects.boq.change',
        subject: { type: 'boq_item', id: costId(500) },
        ngnAmount: '22080000.00',
      }),
    )
    expect(api.updateItem).not.toHaveBeenCalled()

    await user.type(within(send).getByLabelText('Why?'), 'BUA raised the price')
    await user.click(within(send).getByRole('button', { name: 'Send for approval' }))

    expect(api.updateItem).toHaveBeenCalledWith(
      expect.objectContaining({ rate: '9800.00', reason: 'BUA raised the price' }),
    )
    expect(toasts.success).toHaveBeenCalledWith('Sent to Olumide Bankole for approval')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('saves a wording-only edit at once, without asking', async () => {
    api.updateItem.mockResolvedValue({ item: boqItem(), summary: boqSummary(), waiting: null })
    renderSheet()

    const description = await screen.findByLabelText('Description')
    await user.type(description, ', Block C')
    await user.click(screen.getByRole('button', { name: 'Save item' }))

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Item saved'))
    expect(approvals.preview).not.toHaveBeenCalled()
    expect(api.updateItem.mock.calls[0]?.[0]).not.toHaveProperty('reason')
  })

  it('freezes an item while a change to it waits, with Cancel request for the maker', async () => {
    approvals.cancel.mockResolvedValue({ notice: 'Request cancelled' })
    renderSheet([
      {
        requestId: costId(900),
        kind: 'edit',
        description: 'Cement 42.5R for columns and beams',
        phaseId: costId(103),
        itemId: costId(500),
        jobId: null,
        amount: '22080000.00',
        delta: '22080000.00',
        line: null,
        waitingOn: 'Olumide Bankole',
        mine: true,
      },
    ])

    expect(await screen.findByText('Change waiting for approval by Olumide Bankole')).toBeVisible()
    expect(screen.getByLabelText('Rate per bag')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save item' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Remove item' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(approvals.cancel).toHaveBeenCalledWith({ id: costId(900) })
  })

  it('offers Cancel request when the change already waiting is this person’s own', async () => {
    api.updateItem.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message:
          'A change to this item is waiting for approval. Cancel the request first, or wait for the decision.',
        data: { reason: 'waiting_for_approval', requestId: costId(901) },
      }),
    )
    approvals.cancel.mockResolvedValue({ notice: 'Request cancelled' })
    renderSheet()

    await user.type(await screen.findByLabelText('Description'), ', Block C')
    await user.click(screen.getByRole('button', { name: 'Save item' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }))

    expect(approvals.cancel).toHaveBeenCalledWith({ id: costId(901) })
  })

  it('says someone else’s change waits, with nothing to cancel', async () => {
    api.updateItem.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'A change to this item is waiting for approval.',
        data: { reason: 'waiting_for_approval' },
      }),
    )
    renderSheet()

    await user.type(await screen.findByLabelText('Description'), ', Block C')
    await user.click(screen.getByRole('button', { name: 'Save item' }))

    expect(
      await screen.findByText(/^Someone else's change to this item is waiting for approval\./),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull()
  })

  it('points to My requests when fifty changes already wait', async () => {
    api.updateItem.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message:
          'You have 50 changes to this BoQ waiting for approval. Wait for decisions, or cancel some, before sending more.',
        data: { reason: 'too_many_waiting' },
      }),
    )
    renderSheet()

    await user.type(await screen.findByLabelText('Description'), ', Block C')
    await user.click(screen.getByRole('button', { name: 'Save item' }))

    expect(await screen.findByText(/^You have 50 changes to this BoQ/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'See my requests' })).toBeVisible()
  })
})
