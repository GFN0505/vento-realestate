import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Bill } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { BILL, billFixture } from './bill.fixture'
import { BillPage } from './bill-page'
import { paymentFixture, REVERSAL_REQUEST } from './pay.fixture'

const route = vi.hoisted(() => ({ navigate: vi.fn(), get: vi.fn() }))

vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('./bills-route', () => ({ billsRoute: { useNavigate: () => route.navigate } }))
vi.mock('./bills-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./bills-queries')>()),
  billQuery: (id: string) => ({
    queryKey: ['t-bill', id],
    queryFn: () => route.get(id),
    retry: false,
  }),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a href="/x" className={className}>
      {children}
    </a>
  ),
}))
vi.mock('./pay-bill-lazy', () => ({
  preloadPayBill: () => {},
  LazyPayBill: ({ open }: { open: boolean }) => (open ? <p>Pay sheet open</p> : null),
}))
vi.mock('./reverse-payment-lazy', () => ({
  LazyReversePayment: ({ open }: { open: boolean }) => (open ? <p>Reverse sheet open</p> : null),
}))

const pdf = vi.hoisted(() => ({ download: vi.fn(), follow: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: { ...real.client, finance: { taxes: { creditNoteDownload: pdf.download } } },
  }
})
vi.mock('@/lib/pdf-share', () => ({ followLink: pdf.follow }))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  route.navigate.mockResolvedValue(undefined)
})

const FINANCE = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.vendor_bills', earlyAccess: false },
  ],
})
const can = (patch: Partial<Bill['can']> = {}): Bill['can'] => ({
  edit: false,
  send: false,
  void: false,
  pay: false,
  reversePayment: false,
  ...patch,
})

function renderBill(bill: Bill, sheet?: 'pay' | 'reverse', payment?: string) {
  route.get.mockResolvedValue(bill)
  return renderWithMe(<BillPage billId={BILL} sheet={sheet} payment={payment} />, FINANCE)
}

const partPaid = (patch: Partial<Bill> = {}) =>
  billFixture({
    status: 'part_paid',
    total: '26875000.00',
    paid: '13437500.00',
    outstanding: '13437500.00',
    payments: [paymentFixture({ settled: '13437500.00', wht: '250000.00', bank: '13187500.00' })],
    // Today's rule on what's left (the payment engine at Lagos today).
    whtPreview: {
      asOf: '2026-12-29',
      lines: [
        {
          position: 1,
          category: 'supply_goods',
          rate: '2.0000',
          doubled: false,
          amount: '250000.00',
          missing: false,
        },
      ],
      total: '250000.00',
      verified: true,
      note: 'Worked out again on the payment date.',
      smallBusinessNote: null,
    },
    can: can({ pay: true, reversePayment: true }),
    ...patch,
  })

describe('a bill with payments', () => {
  it('offers Record payment on an approved bill and opens it from the address', async () => {
    renderBill(billFixture({ status: 'approved', can: can({ pay: true, void: true }) }))
    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }))
    expect(route.navigate).toHaveBeenCalled()
  })

  it('turns Record payment off while a void waits, saying why', async () => {
    renderBill(
      billFixture({
        status: 'approved',
        voidWaiting: {
          requestId: REVERSAL_REQUEST,
          by: 'Grace Umeh',
          reason: 'Duplicate',
          waitingFor: null,
        },
        can: can(),
      }),
    )
    const pay = await screen.findByRole('button', { name: 'Record payment' })
    // Focusable while off, and described by the void banner (said once, there).
    expect(pay).toHaveAttribute('aria-disabled', 'true')
    expect(pay).toHaveAccessibleDescription(/Void waiting for approval/)
    await userEvent.click(pay)
    expect(route.navigate).not.toHaveBeenCalled()
  })

  it('shows Part paid with what is left, what was paid and WHT kept back', async () => {
    renderBill(partPaid())
    const steps = await screen.findByRole('list', { name: 'Steps' })
    expect(steps).toHaveTextContent('Part paid · ₦13.4m left')
    const amounts = screen.getByRole('region', { name: 'Amounts' })
    // Each row is a label and its figure.
    const row = (label: string) => within(amounts).getByText(label).closest('dt')?.parentElement
    expect(row('Paid')).toHaveTextContent('₦13,437,500.00')
    expect(row('of which WHT kept back')).toHaveTextContent('₦250,000.00')
    expect(row('Left to pay')).toHaveTextContent('₦13,437,500.00')
    expect(row('WHT on the rest about')).toHaveTextContent('− ₦250,000.00')
    expect(row('To pay after WHT about')).toHaveTextContent('₦13,187,500.00')
  })

  it('lists each payment with its WHT, what left the bank, its entry and who recorded it', async () => {
    renderBill(partPaid())
    const card = await screen.findByRole('region', { name: 'Payments' })
    expect(card).toHaveTextContent('12 Dec 2026 · Wema ··6789 · ref 0045219877')
    expect(card).toHaveTextContent('₦13,437,500.00 settled')
    expect(card).toHaveTextContent('WHT 2% · supply of goods: ₦392,000.00 kept back to the NRS')
    expect(card).toHaveTextContent('₦13,187,500.00 from the bank · JE-0231 · by Aisha Bello')
    const after = screen.getByRole('region', { name: 'After payment' })
    expect(after).toHaveTextContent('Owed to the NRS by Victoria Gardens Dev. Ltd')
  })

  it('offers Reverse payment from the payment’s ⋯ for Finance edit', async () => {
    renderBill(partPaid())
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for the 12 Dec 2026 payment' }),
    )
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reverse payment' }))
    expect(route.navigate).toHaveBeenCalled()
  })

  it('opens Reverse payment from the address for a live payment only', async () => {
    const bill = partPaid()
    renderBill(bill, 'reverse', bill.payments[0]?.id)
    expect(await screen.findByText('Reverse sheet open')).toBeVisible()
  })

  it('says a reversal waits, by whom and why, with no second ⋯', async () => {
    const waiting = paymentFixture({
      reversal: {
        state: 'waiting',
        reason: 'Paid twice',
        by: 'Grace Umeh',
        on: null,
        entry: null,
        requestId: REVERSAL_REQUEST,
      },
    })
    renderBill(partPaid({ payments: [waiting] }))
    const card = await screen.findByRole('region', { name: 'Payments' })
    expect(card).toHaveTextContent('Reversal waiting for approval')
    expect(card).toHaveTextContent('Asked by Grace Umeh · “Paid twice”')
    expect(within(card).queryByRole('button', { name: /More actions/ })).toBeNull()
  })

  it('strikes a reversed payment through and says who reversed it', async () => {
    const reversed = paymentFixture({
      reversal: {
        state: 'reversed',
        reason: 'Paid twice',
        by: 'Olumide Bankole',
        on: '2026-12-14',
        entry: { id: '0193a000-0000-7000-8000-000000000e02', number: 'JE-0240' },
        requestId: null,
      },
    })
    renderBill(
      billFixture({
        status: 'approved',
        payments: [reversed],
        can: can({ pay: true, reversePayment: true }),
      }),
    )
    const card = await screen.findByRole('region', { name: 'Payments' })
    expect(card).toHaveTextContent(
      'Reversed 14 Dec 2026 by Olumide Bankole · “Paid twice” · JE-0240',
    )
    expect(within(card).getByText('₦21,070,000.00 settled')).toHaveClass('line-through')
    expect(screen.queryByRole('region', { name: 'After payment' })).toBeNull()
  })
})

describe('a bill’s WHT once Taxes is in (Finance slice 10)', () => {
  const TAXES = testMe('finance', {
    features: [...FINANCE.features, { key: 'finance.tax', earlyAccess: false }],
  })
  const remittance = {
    id: '0193a000-0000-7000-8000-00000000b001',
    paidOn: '2027-01-15',
    reference: 'NRS-WHT-2027-01-0048817',
    authorityLabel: 'NRS',
    creditNote: { id: '0193a000-0000-7000-8000-00000000b011', number: 'WHT-CN-0001' },
  }
  const paid = (payment: ReturnType<typeof paymentFixture>) =>
    billFixture({
      status: 'paid',
      paid: '21070000.00',
      outstanding: '0.00',
      payments: [payment],
      can: can({ reversePayment: true }),
    })
  const renderAs = (bill: Bill, me = TAXES) => {
    route.get.mockResolvedValue(bill)
    return renderWithMe(<BillPage billId={BILL} />, me)
  }

  it('says by when the WHT is due to the tax office, with Open Taxes', async () => {
    renderAs(paid(paymentFixture({ dueOn: '2027-01-21' })))
    const card = await screen.findByRole('region', { name: 'Payments' })
    expect(card).toHaveTextContent('To remit by 21 Jan 2027')
    const after = screen.getByRole('region', { name: 'After payment' })
    expect(after).toHaveTextContent('Remit to NRS · due 21 Jan 2027')
    expect(after).toHaveTextContent('On the December 2026 WHT schedule')
    expect(within(after).getByRole('link', { name: 'Open Taxes' })).toBeVisible()
    const steps = screen.getByRole('list', { name: 'Steps' })
    expect(steps).toHaveTextContent('WHT remitted')
    expect(steps).toHaveTextContent('Credit note')
  })

  it('without Taxes, no Open Taxes link', async () => {
    renderAs(paid(paymentFixture({ dueOn: '2027-01-21' })), FINANCE)
    const after = await screen.findByRole('region', { name: 'After payment' })
    expect(within(after).queryByRole('link', { name: 'Open Taxes' })).toBeNull()
  })

  it('remitted: the day, reference and credit note, with Download', async () => {
    renderAs(paid(paymentFixture({ remittance })))
    const card = await screen.findByRole('region', { name: 'Payments' })
    expect(card).toHaveTextContent('Remitted 15 Jan · WHT-CN-0001')
    const after = screen.getByRole('region', { name: 'After payment' })
    expect(after).toHaveTextContent('Remitted 15 Jan 2027 · ref NRS-WHT-2027-01-0048817')
    expect(within(after).getByRole('button', { name: 'Download WHT-CN-0001' })).toBeVisible()
    expect(screen.getByRole('list', { name: 'Steps' })).toHaveTextContent('WHT-CN-0001')
  })

  it('a remitted payment can’t be reversed, and ⋯ says why', async () => {
    renderAs(paid(paymentFixture({ remittance })))
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for the 12 Dec 2026 payment' }),
    )
    const item = screen.getByRole('menuitem', { name: 'Reverse payment' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(item).toHaveAccessibleDescription(
      /was remitted to the NRS on 15 Jan 2027.*can’t be reversed/,
    )
    await userEvent.click(item)
    expect(route.navigate).not.toHaveBeenCalled()
  })

  it('step 6 opens the credit note’s PDF', async () => {
    pdf.download.mockResolvedValue({ url: 'https://files.example/cn.pdf', fileName: 'x.pdf' })
    renderAs(paid(paymentFixture({ remittance })))
    const steps = await screen.findByRole('list', { name: 'Steps' })
    await userEvent.click(within(steps).getByRole('button', { name: /^WHT-CN-0001/ }))
    expect(pdf.download).toHaveBeenCalledWith({ id: remittance.creditNote.id })
    await vi.waitFor(() => expect(pdf.follow).toHaveBeenCalledWith('https://files.example/cn.pdf'))
  })

  it('without Taxes, a payment still to remit shows four steps', async () => {
    renderAs(paid(paymentFixture({ dueOn: '2027-01-21' })), FINANCE)
    const steps = await screen.findByRole('list', { name: 'Steps' })
    expect(steps).not.toHaveTextContent('WHT remitted')
  })
})
