import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { encumbranceFixture, parcelFixture } from '../parcel.fixture'
import { EditEncumbranceSheet } from './edit-encumbrance-sheet'

const api = vi.hoisted(() => ({ update: vi.fn() }))
const toasts = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
const latest = vi.hoisted(() => ({ parcel: null as unknown }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { land: { encumbrances: api } },
}))
vi.mock('@/features/land/parcels-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/land/parcels-queries')>()),
  refreshParcel: vi.fn(),
  parcelQuery: () => ({ queryKey: ['parcel'], queryFn: async () => latest.parcel }),
}))

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})

beforeEach(() => vi.clearAllMocks())

const enc = encumbranceFixture({ version: 2 })
const parcel = parcelFixture({ encumbrances: [enc] })
const STALE = new ORPCError('CONFLICT', {
  message: 'Aisha Bello changed this just now. Check it and try again.',
  data: { reason: 'stale' },
})

function renderSheet() {
  const onClose = vi.fn()
  renderWithMe(
    <EditEncumbranceSheet open parcel={parcel} encumbrance={enc} onClose={onClose} />,
    testMe('land_legal'),
  )
  return { onClose }
}

async function changeLawyer(to: string) {
  const lawyer = screen.getByLabelText(/Lawyer/)
  await userEvent.clear(lawyer)
  await userEvent.type(lawyer, to)
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
}

describe('Edit encumbrance', () => {
  it('sends only the field that changed', async () => {
    api.update.mockResolvedValue(parcel)
    const { onClose } = renderSheet()
    await changeLawyer('Banwo & Ighodalo')

    expect(api.update).toHaveBeenCalledWith({
      id: enc.id,
      expectedVersion: 2,
      lawyer: 'Banwo & Ighodalo',
    })
    expect(toasts.success).toHaveBeenCalledWith('Court order updated')
    expect(onClose).toHaveBeenCalled()
  })

  it('after someone else saved, keeps what was typed and saves against the fresh version', async () => {
    latest.parcel = { ...parcel, encumbrances: [{ ...enc, version: 3, reference: 'NEW/REF' }] }
    api.update.mockRejectedValueOnce(STALE).mockResolvedValueOnce(parcel)
    const { onClose } = renderSheet()
    await changeLawyer('Banwo & Ighodalo')

    expect(await screen.findByText(/Aisha Bello changed this/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Lawyer/)).toHaveValue('Banwo & Ighodalo')
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(api.update).toHaveBeenLastCalledWith({
      id: enc.id,
      expectedVersion: 3,
      lawyer: 'Banwo & Ighodalo',
    })
  })

  it('closes with the reason when it was cleared meanwhile', async () => {
    latest.parcel = { ...parcel, encumbrances: [{ ...enc, status: 'cleared' }] }
    api.update.mockRejectedValueOnce(
      new ORPCError('CONFLICT', {
        message: 'This court order is already cleared.',
        data: { reason: 'encumbrance_cleared' },
      }),
    )
    const { onClose } = renderSheet()
    await changeLawyer('Banwo & Ighodalo')

    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toasts).toHaveBeenCalledWith('This court order is already cleared.')
  })
})
