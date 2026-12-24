import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { listEntries, saveEntry, updateEntry } from '../site-diary/outbox/outbox'
import {
  freshPhone,
  HALIMA,
  KUNLE,
  newDelivery,
  PO_ID,
  PO_LINE_ID,
  photo,
} from '../site-diary/outbox/outbox.test-helpers'
import { GoodsPage } from './goods-page'
import { deliveryToEdit, type GoodsData } from './goods-setup'

const t = vi.hoisted(() => ({ navigate: vi.fn(), sendNow: vi.fn() }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/goods/new">{children}</a>,
  useNavigate: () => t.navigate,
}))
vi.mock('../site-diary/runtime', () => ({ startRuntime: () => ({ sendNow: t.sendNow }) }))
vi.mock('@/lib/use-unsaved-guard', () => ({
  useUnsavedGuard: () => ({ asking: false, discard: vi.fn(), keepEditing: vi.fn() }),
}))

beforeEach(async () => {
  vi.clearAllMocks()
  t.sendNow.mockResolvedValue('pending')
  await freshPhone()
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
})

const OVER = 'Only 0 bags are left on PO-0007 for Cement 42.5R. Raise another PO for the extra.'

/** Halima's delivery of 1,200 bags with two delivery note photos, refused on sync. */
async function refusedDelivery() {
  const delivery = newDelivery(HALIMA, {
    payload: {
      ...newDelivery(HALIMA).payload,
      deliveryNoteNumber: 'BUA-DN-77120',
      lines: [
        {
          poLineId: PO_LINE_ID,
          accepted: '1180.000',
          rejected: '20.000',
          rejectReason: 'damaged',
          rejectNote: null,
        },
      ],
    },
  })
  await saveEntry(delivery, [photo(), photo()])
  await updateEntry(delivery.clientId, {
    status: 'refused',
    refusal: { reason: 'over_receipt', message: OVER, at: '2026-11-30T08:00:00Z' },
  })
  return delivery
}

function goodsData(editing: GoodsData['editing']): GoodsData {
  return {
    owner: HALIMA,
    fromPhone: true,
    organizationName: 'Vento Homes Ltd',
    editing,
    setup: {
      signedForDefault: 'Halima Yusuf',
      openPos: [
        {
          id: PO_ID,
          reference: 'PO-0007',
          project: { id: '01938000-0000-7000-8000-0000000000b1', name: 'Victoria Gardens Phase 2' },
          vendorName: 'BUA Distributors Ltd',
          deliverBy: '2026-12-05',
          approvedOn: '2026-11-26',
          lines: [
            {
              id: PO_LINE_ID,
              kind: 'goods',
              description: 'Cement 42.5R',
              unit: 'bag',
              quantity: '2000.000',
              left: '2000.000',
            },
          ],
        },
      ],
    },
  }
}

describe('Edit and send again', () => {
  it('reopens the refused delivery for the person who saved it, and nobody else', async () => {
    const delivery = await refusedDelivery()
    const editing = await deliveryToEdit(HALIMA, delivery.clientId)
    expect(editing?.entry.payload.lines[0]?.accepted).toBe('1180.000')
    expect(editing?.photos).toHaveLength(2)
    expect(await deliveryToEdit(KUNLE, delivery.clientId)).toBeNull()
    expect(await listEntries(KUNLE)).toEqual([])
  })

  it('restores the values and photos in the receive form, with why it was refused', async () => {
    const delivery = await refusedDelivery()
    const editing = await deliveryToEdit(HALIMA, delivery.clientId)
    renderWithMe(
      <GoodsPage data={goodsData(editing)} search={{ from: delivery.clientId }} />,
      testMe('project_manager'),
    )

    expect(screen.getByRole('status')).toHaveTextContent(OVER)
    expect(await screen.findByLabelText('Accepted')).toHaveValue('1180')
    expect(screen.getByLabelText(/Rejected/)).toHaveValue('20')
    expect(screen.getByRole('button', { name: 'Damaged' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText(/Delivery note number/)).toHaveValue('BUA-DN-77120')
    expect(screen.getAllByRole('img', { name: /^Delivery note \d/ })).toHaveLength(2)
  })
})

describe('Receive goods form', () => {
  it('pre-fills what is left and refuses a save without a delivery note photo', async () => {
    renderWithMe(
      <GoodsPage data={goodsData(null)} search={{ po: PO_ID }} />,
      testMe('project_manager'),
    )
    expect(await screen.findByLabelText('Accepted')).toHaveValue('2000')
    expect(screen.getByLabelText('Signed for by')).toHaveValue('Halima Yusuf')
    // Everything left is pre-filled: + has nothing more to add, − takes one bag off.
    expect(screen.getByRole('button', { name: 'One more bag accepted' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'One fewer bag accepted' })).toBeEnabled()
    expect(screen.getByText(/At least one photo/)).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: /^Save delivery/ }))
    expect(screen.getByText('Add a photo of the delivery note.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Camera' })).toHaveFocus()
  })

  it('says how much is left when more is typed', async () => {
    renderWithMe(
      <GoodsPage data={goodsData(null)} search={{ po: PO_ID }} />,
      testMe('project_manager'),
    )
    const accepted = await screen.findByLabelText('Accepted')
    await userEvent.clear(accepted)
    await userEvent.type(accepted, '2001')
    await userEvent.tab()
    expect(
      screen.getByText(
        'Only 2,000 bags are left on PO-0007 for Cement 42.5R. Raise another PO for the extra.',
      ),
    ).toBeInTheDocument()
  })
})

describe('saving an edited delivery', () => {
  async function openEdit() {
    const delivery = await refusedDelivery()
    const editing = await deliveryToEdit(HALIMA, delivery.clientId)
    renderWithMe(
      <GoodsPage data={goodsData(editing)} search={{ from: delivery.clientId }} />,
      testMe('project_manager'),
    )
    const accepted = await screen.findByLabelText('Accepted')
    await userEvent.clear(accepted)
    await userEvent.type(accepted, '50')
    return delivery
  }

  it('keeps when it was delivered and that it waited, replacing the refused one', async () => {
    const delivery = await openEdit()
    await userEvent.click(screen.getByRole('button', { name: /^Save delivery/ }))
    expect(await screen.findByText('Delivery saved on this phone')).toBeVisible()
    const entries = await listEntries(HALIMA)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      kind: 'goods',
      savedAt: delivery.savedAt,
      waited: true,
      payload: { receivedOn: delivery.payload.receivedOn },
    })
    expect(entries[0]?.clientId).not.toBe(delivery.clientId)
  })

  it('saves nothing when the refused delivery went back to sending meanwhile', async () => {
    const delivery = await openEdit()
    await updateEntry(delivery.clientId, { status: 'sending' })
    await userEvent.click(screen.getByRole('button', { name: /^Save delivery/ }))
    await vi.waitFor(async () => {
      const entries = await listEntries(HALIMA)
      expect(entries.map((e) => [e.clientId, e.status])).toEqual([[delivery.clientId, 'sending']])
    })
    expect(screen.getByLabelText('Accepted')).toHaveValue('50')
  })

  it('reopens a delivery the server refused at once, with why', async () => {
    t.sendNow.mockResolvedValue('refused')
    await openEdit()
    await userEvent.click(screen.getByRole('button', { name: /^Save delivery/ }))
    await vi.waitFor(() =>
      expect(t.navigate).toHaveBeenCalledWith({
        to: '/goods/new',
        search: { po: PO_ID, from: expect.any(String) },
        replace: true,
      }),
    )
  })

  it('settles a delivery kept on the phone, and Undo gives the form it back', async () => {
    await openEdit()
    await userEvent.click(screen.getByRole('button', { name: /^Save delivery/ }))
    expect(await screen.findByText(/It sends when you have signal/)).toBeVisible()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByLabelText('Accepted')).toHaveValue('50')
    expect(await listEntries(HALIMA)).toEqual([])
  })

  it('starts the next delivery from what is left after the one kept on the phone', async () => {
    await openEdit()
    await userEvent.click(screen.getByRole('button', { name: /^Save delivery/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Receive another delivery' }))
    expect(await screen.findByLabelText('Accepted')).toHaveValue('1950')
  })
})
