import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EVIDENCE_REQUIRED } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { testMe } from '@vento/ui/test/me'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { encumbranceFixture, parcelFixture } from '../parcel.fixture'
import { AddEncumbranceSheet } from './add-encumbrance-sheet'

const api = vi.hoisted(() => ({ record: vi.fn() }))
const files = vi.hoisted(() => ({ fileId: null as string | null }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { land: { encumbrances: api } },
}))
vi.mock('@/lib/upload/use-file-upload', async () => {
  const { fakeUploads: fake } = await import('./uploads.test-helpers')
  return { useFileUpload: () => fake(files.fileId) }
})
vi.mock('@/components/file-drop', () => ({
  FileDrop: ({ title }: { title: string }) => (
    <>
      <p>{title}</p>
      <input type="file" aria-label="File" />
    </>
  ),
}))
vi.mock('@/features/land/parcels-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/land/parcels-queries')>()),
  refreshParcel: vi.fn(),
}))

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})

beforeEach(() => {
  vi.clearAllMocks()
  files.fileId = null
  localStorage.clear()
})

const FILE = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a99'
const parcel = parcelFixture({ encumbrances: [encumbranceFixture({ status: 'cleared' })] })

function renderSheet() {
  const onClose = vi.fn()
  renderWithMe(<AddEncumbranceSheet open parcel={parcel} onClose={onClose} />, testMe('land_legal'))
  return { onClose }
}

async function fillCourtOrder() {
  await userEvent.selectOptions(screen.getByLabelText('Type'), 'court_order')
  await userEvent.type(screen.getByLabelText('Claimant or holder'), 'Ogunbiyi family')
}

describe('Add encumbrance', () => {
  it('starts with no type, today and the lawyer last used on this parcel', () => {
    renderSheet()

    expect(screen.getByLabelText('Type')).toHaveValue('')
    expect(screen.getByLabelText('Date served or lodged')).toHaveValue(todayInLagos())
    expect(screen.getByLabelText(/Lawyer/)).toHaveValue('Adebanjo & Co.')
  })

  it('locks the sales block on for a court order and names the hearing', async () => {
    renderSheet()
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'court_order')

    expect(screen.getByRole('switch')).toBeChecked()
    expect(screen.getByRole('switch')).toBeDisabled()
    expect(screen.getByText('A court order always blocks sales.')).toBeInTheDocument()
    expect(screen.getByLabelText(/Hearing/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record and block sales' })).toBeInTheDocument()
  })

  it('lets a mortgage leave sales open, off by default', async () => {
    renderSheet()
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'mortgage')

    expect(screen.getByRole('switch')).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Record mortgage' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch'))
    expect(screen.getByRole('button', { name: 'Record and block sales' })).toBeInTheDocument()
  })

  it('asks for the evidence before recording', async () => {
    renderSheet()
    await fillCourtOrder()
    await userEvent.click(screen.getByRole('button', { name: 'Record and block sales' }))

    expect(screen.getByText('Attach the court order.')).toBeInTheDocument()
    expect(api.record).not.toHaveBeenCalled()
  })

  it('asks for the shared evidence line before a type is chosen', async () => {
    renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Record' }))

    expect(screen.getByText(EVIDENCE_REQUIRED)).toBeInTheDocument()
  })

  it('names the mortgage deed in the drop zone for a mortgage', async () => {
    renderSheet()
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'mortgage')

    expect(screen.getByText('Drop the mortgage deed here')).toBeInTheDocument()
  })

  it('clears the claimant error when the type changes', async () => {
    renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Record' }))
    expect(screen.getByText(/Enter who holds the claim/)).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'mortgage')

    expect(screen.queryByText(/Enter who holds the claim/)).not.toBeInTheDocument()
  })

  it('records it with the evidence, blocks sales and says so', async () => {
    files.fileId = FILE
    api.record.mockResolvedValue(parcel)
    const { onClose } = renderSheet()
    await fillCourtOrder()
    await userEvent.click(screen.getByRole('button', { name: 'Record and block sales' }))

    expect(api.record).toHaveBeenCalledWith(
      expect.objectContaining({
        parcelId: parcel.id,
        type: 'court_order',
        blocksSales: true,
        claimant: 'Ogunbiyi family',
        evidence: { fileId: FILE },
      }),
    )
    expect(toasts.success).toHaveBeenCalledWith(
      'Court order recorded. Sales on this parcel are blocked.',
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('puts a refused date on the date field and keeps what was typed', async () => {
    files.fileId = FILE
    api.record.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: 'Enter a date on or before today.',
        data: { reason: 'future_date' },
      }),
    )
    renderSheet()
    await fillCourtOrder()
    await userEvent.click(screen.getByRole('button', { name: 'Record and block sales' }))

    expect(await screen.findByText('Enter a date on or before today.')).toBeInTheDocument()
    expect(screen.getByLabelText('Claimant or holder')).toHaveValue('Ogunbiyi family')
  })
})
