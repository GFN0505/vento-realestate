import { ORPCError } from '@orpc/client'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import {
  BILL,
  billFixture,
  draftFixture,
  FILE,
  unbilledFixture,
  vendorTaxFixture,
} from './bill.fixture'
import { BillForm } from './bill-form'

const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), send: vi.fn() }))
const route = vi.hoisted(() => ({ navigate: vi.fn() }))
const upload = vi.hoisted(() => ({ done: [] as { fileId: string }[] }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('./bills-route', () => ({ billsRoute: { useNavigate: () => route.navigate } }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/upload/use-file-upload', () => ({
  useFileUpload: () => ({
    purpose: 'vendor_invoice',
    items: upload.done.map((d, i) => ({ key: `k${i}`, ...d })),
    done: upload.done,
    pendingCount: 0,
    failedCount: 0,
    add: vi.fn(),
    retry: vi.fn(),
    remove: vi.fn(),
    reset: vi.fn(),
    allSettled: true,
  }),
}))
vi.mock('@/components/file-drop', () => ({ FileDrop: () => <div>Invoice drop zone</div> }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { finance: { bills: api } },
}))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  upload.done = []
  route.navigate.mockResolvedValue(undefined)
})

const FINANCE = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.vendor_bills', earlyAccess: false },
  ],
})

function renderForm(
  patch: {
    goods?: ReturnType<typeof unbilledFixture> | null
    draft?: Partial<ReturnType<typeof draftFixture>>
  } = {},
) {
  const draft = { ...draftFixture(), ...patch.draft }
  const vendor = draft.vendor ?? vendorTaxFixture()
  const goods = patch.goods === undefined ? unbilledFixture() : patch.goods
  return renderWithMe(
    <BillForm draft={draft} vendor={vendor} goods={goods} onChangeStart={vi.fn()} />,
    FINANCE,
  )
}

async function fillInvoice(total: string) {
  await userEvent.type(screen.getByRole('textbox', { name: 'Invoice number' }), 'BUA-INV-55821')
  const date = screen.getByLabelText('Invoice date')
  await userEvent.clear(date)
  await userEvent.type(date, '2026-12-20')
  await userEvent.type(screen.getByRole('textbox', { name: /Invoice total/ }), total)
}

describe('New bill', () => {
  it('starts from the PO with what is received and not billed', async () => {
    renderForm()
    const line = await screen.findByRole('listitem', { name: 'Cement 42.5R' })
    expect(within(line).getByText(/available 800/)).toBeVisible()
    expect(within(line).getByRole('textbox', { name: /Quantity/ })).toHaveValue('800')
    expect(within(line).getByText('₦3,920,000.00')).toBeVisible()
  })

  it('checks the invoice total against the lines as it is typed', async () => {
    renderForm()
    await fillInvoice('4214000.40')
    expect(await screen.findByText(/Differs by ₦0\.40/)).toBeVisible()
    expect(screen.getByText(/posted as rounding/)).toBeVisible()
    const total = screen.getByRole('textbox', { name: /Invoice total/ })
    await userEvent.clear(total)
    await userEvent.type(total, '4214000')
    expect(await screen.findByText('Matches')).toBeVisible()
  })

  it('marks a rate above the PO in amber words', async () => {
    renderForm()
    const line = await screen.findByRole('listitem', { name: 'Cement 42.5R' })
    const rate = within(line).getByRole('textbox', { name: 'Rate' })
    await userEvent.clear(rate)
    await userEvent.type(rate, '4950')
    expect(within(line).getByText('₦4,950.00 a bag · PO says ₦4,900.00')).toBeVisible()
  })

  it('holds Send for approval until the invoice is attached', async () => {
    renderForm()
    expect(await screen.findByRole('button', { name: 'Send for approval' })).toBeDisabled()
    expect(screen.getAllByText(/Attach the invoice/i).length).toBeGreaterThan(0)
  })

  it('refuses more than is received and not billed, beside the line, and moves there', async () => {
    renderForm()
    const line = await screen.findByRole('listitem', { name: 'Cement 42.5R' })
    const quantity = within(line).getByRole('textbox', { name: /Quantity/ })
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '900')
    await fillInvoice('4214000')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await within(line).findByText(/800/, { selector: '[id$="-error"]' })).toBeVisible()
    await waitFor(() => expect(quantity).toHaveFocus())
    expect(api.create).not.toHaveBeenCalled()
  })

  it('saves a draft with money as text, and opens it', async () => {
    api.create.mockResolvedValue(billFixture())
    renderForm()
    await fillInvoice('4214000')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.create).toHaveBeenCalled())
    expect(api.create.mock.calls[0]?.[0]).toMatchObject({
      invoiceNumber: 'BUA-INV-55821',
      invoiceTotal: '4214000',
      lines: [{ kind: 'po', quantity: '800', rate: '4900.00' }],
    })
    await waitFor(() =>
      expect(route.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ params: { billId: BILL }, replace: true }),
      ),
    )
    expect(toasts.success).toHaveBeenCalledWith('BILL-0001 saved as a draft')
  })

  it("puts the server's refusal beside its field, in the server's words", async () => {
    upload.done = [{ fileId: FILE }]
    api.create.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'BUA-INV-55821 is already on BILL-0003.',
        data: { reason: 'invoice_exists', field: 'invoiceNumber' },
      }),
    )
    renderForm()
    await fillInvoice('4214000')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('BUA-INV-55821 is already on BILL-0003.')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Invoice number' })).toHaveValue('BUA-INV-55821')
  })

  it('starts free lines with a project cost when there is no PO', async () => {
    renderForm({ goods: null })
    expect(await screen.findByText('Lines without a purchase order')).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Project' })).toBeVisible()
  })

  it('refuses an amount past what a bill can hold, beside the field, without breaking', async () => {
    renderForm()
    const quantity = screen.getByLabelText(/^Quantity/)
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '99999999999')
    expect(screen.getAllByText('Amount is too large').length).toBeGreaterThan(0)
    await fillInvoice('1000')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(api.create).not.toHaveBeenCalled()
    expect(quantity).toHaveAttribute('aria-invalid', 'true')
  })

  it('asks for a project in words, never "Invalid ID"', async () => {
    renderForm({ goods: null })
    await fillInvoice('1000')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() =>
      expect(screen.getAllByText('Choose a project').some((el) => el.tagName !== 'OPTION')).toBe(
        true,
      ),
    )
    expect(screen.queryByText(/Invalid ID/i)).toBeNull()
  })

  it('says a bill can’t be saved when there is no VAT rate, never “No VAT: no VAT”', async () => {
    renderForm({ draft: { vatRule: null } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /no VAT rate for .* this bill can't be saved/,
    )
    expect(screen.queryByText(/No VAT: no VAT/)).toBeNull()
  })

  it('moves focus to the new line from Add line', async () => {
    renderForm({ goods: null })
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Project cost' }))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
    await waitFor(() => {
      const items = screen.getAllByRole('listitem')
      expect(items.at(-1)?.contains(document.activeElement)).toBe(true)
    })
  })

  it('sends from the bill page: saves, then opens the bill with Send for approval', async () => {
    upload.done = [{ fileId: FILE }]
    api.create.mockResolvedValue(billFixture())
    renderForm()
    await fillInvoice('4214000')
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    await waitFor(() =>
      expect(route.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ params: { billId: BILL }, replace: true }),
      ),
    )
    const call = route.navigate.mock.calls[0]?.[0] as { search: (p: object) => object }
    expect(call.search({ entity: 'x' })).toEqual({ entity: 'x', sheet: 'send' })
    expect(api.send).not.toHaveBeenCalled()
  })

  it('editing a draft offers its own old-books line again from the server’s figure', async () => {
    const po = billFixture().lines[0]
    if (!po) throw new Error('The fixture has a line')
    const old = {
      ...po,
      id: '0193a000-0000-7000-8000-000000000a12',
      position: 2,
      kind: 'old_books' as const,
      description: 'Old invoice LRC-090',
      unit: null,
      quantity: null,
      rate: null,
      poRate: null,
      purchaseOrderLineId: null,
      project: null,
      phase: null,
      amount: '1000000.00',
    }
    // The server left this draft's own ₦1,000,000.00 out of what's held (`billId`).
    const draft = { ...draftFixture(), oldBooksBalance: '1000000.00' }
    renderWithMe(
      <BillForm
        draft={draft}
        vendor={vendorTaxFixture()}
        goods={unbilledFixture()}
        bill={billFixture({ lines: [po, old] })}
        onChangeStart={null}
      />,
      FINANCE,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Old invoice LRC-090' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }))
    expect(
      await screen.findByRole('menuitem', { name: 'Invoice from the old books' }),
    ).toBeVisible()
  })
})
