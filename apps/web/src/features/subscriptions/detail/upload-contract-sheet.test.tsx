import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { testMe } from '@/test/me'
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
})
