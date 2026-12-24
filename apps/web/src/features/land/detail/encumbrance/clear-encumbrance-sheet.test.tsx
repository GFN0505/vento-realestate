import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CLEARANCE_EVIDENCE_REQUIRED, type PreviewApprovalOutput } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { testMe } from '@vento/ui/test/me'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { encumbranceFixture, parcelFixture } from '../parcel.fixture'
import { ClearEncumbranceSheet } from './clear-encumbrance-sheet'

const api = vi.hoisted(() => ({ requestClear: vi.fn() }))
const files = vi.hoisted(() => ({ fileId: null as string | null }))
const preview = vi.hoisted(() => ({ answer: null as unknown }))
const toasts = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
const latest = vi.hoisted(() => ({ parcel: null as unknown }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { land: { encumbrances: api } },
}))
vi.mock('@/features/approvals/send/approval-preview', () => ({
  approvalPreviewQuery: () => ({ queryKey: ['preview'], queryFn: async () => preview.answer }),
}))
vi.mock('@/lib/upload/use-file-upload', async () => {
  const { fakeUploads } = await import('./uploads.test-helpers')
  return { useFileUpload: () => fakeUploads(files.fileId) }
})
vi.mock('@/components/file-drop', () => ({
  FileDrop: () => <input type="file" aria-label="File" />,
}))
vi.mock('@/features/land/parcels-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/land/parcels-queries')>()),
  refreshParcel: vi.fn(),
  // The catch-up after a refusal: the parcel as it is now.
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

const CHAIN = 'Needs approval by Land & legal, Finance or Admin, then Owner.'
const needs = (blocked: string | null = null): PreviewApprovalOutput => ({
  needed: true,
  chain: CHAIN,
  policy: 'Clear an encumbrance',
  blocked,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
})

beforeEach(() => {
  vi.clearAllMocks()
  files.fileId = null
  preview.answer = needs()
})

const enc = encumbranceFixture()
const parcel = parcelFixture({ encumbrances: [enc] })

function renderSheet() {
  const onClose = vi.fn()
  renderWithMe(
    <ClearEncumbranceSheet open parcel={parcel} encumbrance={enc} onClose={onClose} />,
    testMe('land_legal'),
  )
  return { onClose }
}

const send = () => screen.getByRole('button', { name: 'Send for approval' })

describe('Clear encumbrance', () => {
  it('says what is cleared, today, and who approves before sales unblock', async () => {
    renderSheet()

    expect(
      screen.getByText('Court order FHC/L/CS/1182/2026 · since 4 Nov 2026'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Cleared on')).toHaveValue(todayInLagos())
    expect(
      await screen.findByText(`${CHAIN} Sales unblock once it's approved.`),
    ).toBeInTheDocument()
  })

  it('fills the note with Recorded in error', async () => {
    renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Recorded in error' }))

    expect(screen.getByLabelText(/Note/)).toHaveValue('Recorded in error')
  })

  it('shows why it can’t be sent when nobody can approve, and keeps sending off', async () => {
    preview.answer = needs('Clearing an encumbrance needs an approval rule. Ask an owner.')
    renderSheet()

    expect(
      await screen.findByText('Clearing an encumbrance needs an approval rule. Ask an owner.'),
    ).toBeInTheDocument()
    expect(send()).toBeDisabled()
  })

  it('asks for the evidence of clearance first', async () => {
    renderSheet()
    await screen.findByText(new RegExp(CHAIN.slice(0, 20)))
    await userEvent.click(send())

    expect(screen.getByText(CLEARANCE_EVIDENCE_REQUIRED)).toBeInTheDocument()
    expect(api.requestClear).not.toHaveBeenCalled()
  })

  it('sends it for approval with the reason and shows the engine’s notice', async () => {
    files.fileId = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a99'
    api.requestClear.mockResolvedValue({
      parcel,
      notice: 'Sent to Aisha Bello for approval',
      pendingRequestId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a98',
    })
    const { onClose } = renderSheet()
    await screen.findByText(new RegExp(CHAIN.slice(0, 20)))
    await userEvent.click(send())
    const dialog = await screen.findByRole('dialog', { name: 'Send for approval' })
    await userEvent.type(within(dialog).getByLabelText('Why?'), 'Struck out on appeal')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }))

    expect(api.requestClear).toHaveBeenCalledWith(
      expect.objectContaining({
        id: enc.id,
        expectedVersion: enc.version,
        clearedOn: todayInLagos(),
        evidence: { fileId: files.fileId },
        reason: 'Struck out on appeal',
      }),
    )
    expect(toasts.success).toHaveBeenCalledWith('Sent to Aisha Bello for approval')
    expect(onClose).toHaveBeenCalled()
  })
})

const REQUEST = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a98'

async function sendWithReason(reason = 'Struck out on appeal') {
  await screen.findByText(new RegExp(CHAIN.slice(0, 20)))
  await userEvent.click(send())
  const dialog = await screen.findByRole('dialog', { name: 'Send for approval' })
  const why = within(dialog).getByLabelText('Why?')
  await userEvent.clear(why)
  await userEvent.type(why, reason)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }))
  return dialog
}

describe('Clear encumbrance, when the page is behind', () => {
  it('catches up after someone else saved and sends again against the fresh version', async () => {
    files.fileId = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a99'
    latest.parcel = { ...parcel, encumbrances: [{ ...enc, version: 4 }] }
    api.requestClear
      .mockRejectedValueOnce(
        new ORPCError('CONFLICT', {
          message: 'Aisha Bello changed this just now. Check it and try again.',
          data: { reason: 'stale' },
        }),
      )
      .mockResolvedValueOnce({
        parcel,
        notice: 'Sent to Aisha Bello for approval',
        pendingRequestId: REQUEST,
      })
    const { onClose } = renderSheet()
    const dialog = await sendWithReason()

    expect(await within(dialog).findByText(/Aisha Bello changed this/)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }))

    expect(api.requestClear).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 4 }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('closes with Open it when someone already asked to clear it', async () => {
    files.fileId = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a99'
    const waiting = {
      requestId: REQUEST,
      waitingFor: 'Finance',
      requestedAt: '2026-11-28T09:00:00.000Z',
      isOwn: false,
    }
    latest.parcel = { ...parcel, encumbrances: [{ ...enc, pendingClear: waiting }] }
    api.requestClear.mockRejectedValueOnce(
      new ORPCError('CONFLICT', {
        message: "There's already a request waiting for this.",
        data: { reason: 'approval_pending', requestId: REQUEST },
      }),
    )
    const { onClose } = renderSheet()
    await sendWithReason()

    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toasts).toHaveBeenCalledWith(
      "There's already a request waiting for this.",
      expect.objectContaining({ action: expect.objectContaining({ label: 'Open it' }) }),
    )
  })

  it('starts Why? with the note, and the summary lists it', async () => {
    files.fileId = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a99'
    renderSheet()
    await userEvent.type(screen.getByLabelText(/Note/), 'Caveator withdrew')
    await screen.findByText(new RegExp(CHAIN.slice(0, 20)))
    await userEvent.click(send())
    const dialog = await screen.findByRole('dialog', { name: 'Send for approval' })

    expect(within(dialog).getByLabelText('Why?')).toHaveValue('Caveator withdrew')
    expect(within(dialog).getByText('Note: Caveator withdrew')).toBeInTheDocument()
  })

  it('adds Recorded in error on a new line after a note already typed', async () => {
    renderSheet()
    await userEvent.type(screen.getByLabelText(/Note/), 'Wrong parcel')
    await userEvent.click(screen.getByRole('button', { name: 'Recorded in error' }))

    expect(screen.getByLabelText(/Note/)).toHaveValue('Wrong parcel\nRecorded in error')
  })
})
