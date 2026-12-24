import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UploadItem } from '@/lib/upload/upload-item'
import type { FileUploads } from '@/lib/upload/use-file-upload'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { subscriptionFixture } from './subscription.fixture'
import { UploadContractSheet } from './upload-contract-sheet'

const api = vi.hoisted(() => ({ add: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, sales: { contracts: api } } }
})

vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))

// The file list as the sheet reads it: empty unless a test sets what was picked.
const files = vi.hoisted(() => ({ items: [] as UploadItem[] }))
vi.mock('@/lib/upload/use-file-upload', () => ({
  useFileUpload: (): FileUploads => ({
    purpose: 'sales_contract',
    items: files.items,
    add: vi.fn(),
    retry: vi.fn(),
    remove: vi.fn(),
    reset: vi.fn(),
    pendingCount: 0,
    failedCount: files.items.filter((i) => i.status === 'failed').length,
    allSettled: true,
    done: files.items.filter((i) => i.status === 'done'),
  }),
}))

function item(key: string, status: 'done' | 'failed'): UploadItem {
  const file = new File(['%PDF'], `${key}.pdf`, { type: 'application/pdf' })
  return {
    key,
    file,
    name: `${key}.pdf`,
    size: 4,
    status,
    loaded: 4,
    error: status === 'failed' ? "This file didn't finish uploading." : null,
    canRetry: status === 'failed',
    fileId: status === 'done' ? '01900000-0000-7000-8000-0000000000f1' : null,
    guess: null,
  }
}

beforeEach(() => {
  files.items = []
  api.add.mockReset()
})

holdNetwork()

const sale = subscriptionFixture()

function sheet() {
  const onClose = vi.fn()
  renderWithMe(<UploadContractSheet open s={sale} onClose={onClose} />, testMe('sales'))
  return { onClose }
}

const pdfOf = (name: string, bytes: number, type = 'application/pdf') => {
  const file = new File(['%PDF-1.7'], name, { type })
  Object.defineProperty(file, 'size', { value: bytes })
  return file
}

describe('Upload signed contract', () => {
  it('names the sale and says what file it takes', () => {
    sheet()
    expect(screen.getByRole('dialog', { name: 'Upload signed contract' })).toHaveTextContent(
      'Contract of sale · A-14 · Adaeze Okonkwo',
    )
    expect(
      screen.getByText('PDF, up to 25 MB. Scan every signed page into one file.'),
    ).toBeVisible()
  })

  it('refuses a photo before it uploads, in plain words', async () => {
    const user = userEvent.setup({ applyAccept: false })
    sheet()
    await user.upload(
      screen.getByLabelText('Choose file'),
      pdfOf('contract.jpg', 2048, 'image/jpeg'),
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      "contract.jpg wasn't added. Upload the signed contract as one PDF, up to 25 MB.",
    )
    expect(screen.queryByRole('list', { name: 'Files' })).toBeNull()
  })

  it('refuses a PDF over 25 MB before it uploads', async () => {
    const user = userEvent.setup({ applyAccept: false })
    sheet()
    await user.upload(screen.getByLabelText('Choose file'), pdfOf('scan.pdf', 26 * 1024 * 1024))
    expect(screen.getByRole('alert')).toHaveTextContent(/^scan\.pdf wasn't added\./)
    expect(screen.queryByRole('list', { name: 'Files' })).toBeNull()
  })

  it('asks for the file, and refuses a signed date after today, without calling the server', async () => {
    const user = userEvent.setup()
    sheet()
    await user.type(screen.getByLabelText('Signed on (optional)'), '2999-01-01')
    await user.click(screen.getByRole('button', { name: 'Upload contract' }))
    expect(screen.getByText('Add the signed contract as one PDF.')).toBeVisible()
    expect(screen.getByText("The signed date can't be after today.")).toBeVisible()
    expect(screen.getByLabelText('Signed on (optional)')).toHaveAttribute('aria-invalid', 'true')
    expect(api.add).not.toHaveBeenCalled()
  })

  it('never files an earlier upload when the newest one failed', async () => {
    const user = userEvent.setup()
    files.items = [item('first', 'done'), item('second', 'failed')]
    sheet()
    const submit = screen.getByRole('button', { name: 'Upload contract' })
    expect(submit).toBeDisabled()
    expect(screen.getByText("1 file didn't upload. Try again or remove it.")).toBeVisible()
    await user.click(submit)
    expect(api.add).not.toHaveBeenCalled()
  })

  it("puts the server's signed-date refusal on the date field", async () => {
    const user = userEvent.setup()
    files.items = [item('scan', 'done')]
    const message = "The signed date can't be before the sale was made on 1 Dec 2026."
    api.add.mockRejectedValue(
      new ORPCError('BAD_REQUEST', { message, data: { reason: 'signed_on_before_sale' } }),
    )
    sheet()
    await user.click(screen.getByRole('button', { name: 'Upload contract' }))
    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.getByLabelText('Signed on (optional)')).toHaveAttribute('aria-invalid', 'true')
  })

  it("puts the server's file refusal under the file, which offers Replace file", async () => {
    const user = userEvent.setup()
    files.items = [item('scan', 'done')]
    const message = 'This file is no longer available. Upload it again.'
    api.add.mockRejectedValue(
      new ORPCError('BAD_REQUEST', { message, data: { reason: 'file_unavailable' } }),
    )
    sheet()
    expect(screen.queryByText('Drop the signed PDF here')).toBeNull()
    expect(screen.getByLabelText('Replace file')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Upload contract' }))
    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.getByLabelText('Signed on (optional)')).not.toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })
})
