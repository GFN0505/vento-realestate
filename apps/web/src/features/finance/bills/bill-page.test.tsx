import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ApprovalRequestDetail, Bill } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { BILL, billFixture, PO, PO_LINE, vendorTaxFixture } from './bill.fixture'
import { BillPage } from './bill-page'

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
vi.mock('./void-bill-lazy', () => ({
  LazyVoidBill: ({ open }: { open: boolean }) => (open ? <p>Void sheet open</p> : null),
}))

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

function renderBill(
  bill: Bill | Error,
  me = FINANCE,
  sheet?: 'void' | 'send',
  seed?: (queryClient: QueryClient) => void,
) {
  if (bill instanceof Error) route.get.mockRejectedValue(bill)
  else route.get.mockResolvedValue(bill)
  return renderWithMe(<BillPage billId={BILL} sheet={sheet} />, me, undefined, seed)
}

const REQUEST = '0193a000-0000-7000-8000-000000000c01'
const waitingBill = () =>
  billFixture({
    status: 'waiting',
    waitingFor: 'Finance or Owner',
    waiting: { requestId: REQUEST },
    can: { edit: false, send: false, void: true, pay: false, reversePayment: false },
  })
/** The request as approvals.get reads it: only what the bill page uses. */
const request = (canCancel: boolean) => (queryClient: QueryClient) =>
  queryClient.setQueryData(orpc.approvals.get.queryOptions({ input: { id: REQUEST } }).queryKey, {
    status: 'pending',
    canCancel,
    isOwn: canCancel,
  } as unknown as ApprovalRequestDetail)

describe('the bill page', () => {
  it('gives a draft Edit and Send for approval', async () => {
    renderBill(billFixture())
    expect(await screen.findByRole('heading', { name: /BILL-0001/, level: 1 })).toBeVisible()
    expect(screen.getByText('Draft')).toBeVisible()
    expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Send for approval' })[0]).toBeEnabled()
  })

  it('holds Send for approval until the invoice is attached, and says so', async () => {
    renderBill(
      billFixture({
        invoiceFile: null,
        can: { edit: true, send: false, void: false, pay: false, reversePayment: false },
      }),
    )
    const send = (await screen.findAllByRole('button', { name: 'Send for approval' }))[0]
    expect(send).toBeDisabled()
    expect(screen.getByText(/Attach the invoice/i)).toBeVisible()
  })

  it('says what a waiting bill waits on, with the request', async () => {
    renderBill(
      billFixture({
        status: 'waiting',
        waitingFor: 'Finance or Owner',
        waiting: { requestId: '0193a000-0000-7000-8000-000000000c01' },
        can: { edit: false, send: false, void: true, pay: false, reversePayment: false },
      }),
    )
    expect(await screen.findByText('Waiting for approval')).toBeVisible()
    expect(screen.getAllByText(/Finance or Owner/).length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it('offers Cancel request only when the request says the viewer may', async () => {
    const { unmount } = renderBill(waitingBill(), FINANCE, undefined, request(true))
    expect(await screen.findByRole('button', { name: 'Cancel request' })).toBeVisible()
    unmount()
    renderBill(waitingBill(), FINANCE, undefined, request(false))
    expect(await screen.findByText('Waiting for approval')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull()
  })

  it('shows an approved bill’s void waiting: who asked, why and the request', async () => {
    const VOID_REQUEST = '0193a000-0000-7000-8000-000000000c02'
    const asked = billFixture({
      status: 'approved',
      entry: { id: '0193a000-0000-7000-8000-000000000e01', number: 'JE-0215' },
      voidWaiting: {
        requestId: VOID_REQUEST,
        by: 'Tunde Bakare',
        reason: 'Wrong PO',
        waitingFor: 'Finance or Owner',
      },
      can: { edit: false, send: false, void: false, pay: false, reversePayment: false },
    })
    const voidRequest = (canCancel: boolean) => (queryClient: QueryClient) =>
      queryClient.setQueryData(
        orpc.approvals.get.queryOptions({ input: { id: VOID_REQUEST } }).queryKey,
        { status: 'pending', canCancel, isOwn: canCancel } as unknown as ApprovalRequestDetail,
      )
    const { unmount } = renderBill(asked, FINANCE, undefined, voidRequest(true))
    const banner = await screen.findByRole('region', { name: 'Void' })
    expect(banner).toHaveTextContent('Void waiting for approval by Finance or Owner')
    expect(banner).toHaveTextContent('Requested by Tunde Bakare · “Wrong PO”')
    expect(within(banner).getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(await within(banner).findByRole('button', { name: 'Cancel request' })).toBeVisible()
    // Nothing else to void while it waits.
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
    unmount()
    renderBill(asked, FINANCE, undefined, voidRequest(false))
    expect(await screen.findByRole('region', { name: 'Void' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull()
  })

  it('says who asked for a void that someone else approved', async () => {
    renderBill(
      billFixture({
        status: 'void',
        voided: {
          by: 'Aisha Bello',
          at: '2026-12-29T10:00:00.000Z',
          reason: 'Wrong PO',
          askedBy: 'Tunde Bakare',
        },
        voidEntry: { id: '0193a000-0000-7000-8000-000000000e02', number: 'JE-0221' },
        can: { edit: false, send: false, void: false, pay: false, reversePayment: false },
      }),
    )
    expect(await screen.findByText(/Voided .* by Aisha Bello, asked by Tunde Bakare/)).toBeVisible()
    expect(screen.getByText(/JE-0221 reverses its entry/)).toBeVisible()
  })

  it('puts the total under the title with how it matches, and keeps a void bill’s PO', async () => {
    renderBill(
      billFixture({
        status: 'void',
        can: { edit: false, send: false, void: false, pay: false, reversePayment: false },
      }),
    )
    const header = (await screen.findByRole('heading', { name: /BILL-0001/, level: 1 })).closest(
      'header',
    )
    expect(header).toHaveTextContent('PO-0007')
    expect(header).toHaveTextContent('₦4,214,000.00')
  })

  it('says how a bill without a PO stands, and that a vendor with no VAT has none', async () => {
    renderBill(
      billFixture({
        purchaseOrder: null,
        totals: { ...billFixture().totals, vat: '0.00', total: '3920000.00' },
        vendorTax: vendorTaxFixture({ vatRegistered: false }),
      }),
    )
    expect(await screen.findByText(/No purchase order/)).toBeVisible()
    const amounts = screen.getByRole('region', { name: 'Amounts' })
    expect(within(amounts).getByText('Not VAT registered')).toBeVisible()
    expect(within(amounts).queryByText('No VAT')).toBeNull()
  })

  it('opens Send for approval from the address (New bill’s Send lands here)', async () => {
    renderBill(billFixture(), FINANCE, 'send')
    expect(await screen.findByRole('dialog', { name: 'Send for approval' })).toBeVisible()
  })

  it('says why a draft came back, and offers Send again', async () => {
    renderBill(
      billFixture({ cameBack: { kind: 'rejected', by: 'Olumide Bankole', note: 'Wrong rate' } }),
    )
    expect(await screen.findByText(/Wrong rate/)).toBeVisible()
    expect(screen.getAllByRole('button', { name: 'Send again' })[0]).toBeVisible()
  })

  it('marks a price above the PO in amber words', async () => {
    renderBill(
      billFixture({
        status: 'approved',
        can: { edit: false, send: false, void: true, pay: false, reversePayment: false },
        match: {
          purchaseOrder: { id: PO, reference: 'PO-0007' },
          lines: [
            {
              purchaseOrderLineId: PO_LINE,
              description: 'Cement 42.5R',
              unit: 'bag',
              ordered: '2000.000',
              received: '2000.000',
              billedBefore: '1200.000',
              heldByOthers: '0.000',
              thisBill: '800.000',
              poRate: '4900.00',
              billRate: '4950.00',
              deliveries: [],
              result: 'rate_differs',
            },
          ],
        },
      }),
    )
    expect(await screen.findByText(/₦50\.00 a bag above the PO/)).toBeVisible()
  })

  it("shows a person's tax ID by its last 4 only", async () => {
    renderBill(
      billFixture({
        vendorTax: vendorTaxFixture({
          kind: 'individual',
          name: 'Chidi Okeke',
          taxId: { form: 'nin', last4: '3921' },
        }),
      }),
    )
    expect(await screen.findByText(/NIN ••••3921/)).toBeVisible()
  })

  it('shows WHT as about, with the preview note', async () => {
    renderBill(
      billFixture({
        status: 'approved',
        can: { edit: false, send: false, void: true, pay: false, reversePayment: false },
        whtPreview: {
          asOf: '2026-12-29',
          lines: [
            {
              position: 1,
              category: 'supply_goods',
              rate: '2.0000',
              doubled: false,
              amount: '78400.00',
              missing: false,
            },
          ],
          total: '78400.00',
          verified: false,
          note: 'Worked out again on the payment date.',
          smallBusinessNote: null,
        },
      }),
    )
    const amounts = await screen.findByRole('region', { name: 'Amounts' })
    expect(within(amounts).getAllByText(/WHT about/)[0]).toBeVisible()
    expect(within(amounts).getByText(/Worked out again on the payment date/)).toBeVisible()
  })

  it('opens Void bill from the address, only for Finance edit', async () => {
    renderBill(
      billFixture({
        status: 'approved',
        can: { edit: false, send: false, void: true, pay: false, reversePayment: false },
      }),
      FINANCE,
      'void',
    )
    expect(await screen.findByText('Void sheet open')).toBeVisible()
  })

  it('hides Edit and Send from a viewer', async () => {
    renderBill(
      billFixture({
        can: { edit: false, send: false, void: false, pay: false, reversePayment: false },
      }),
      testMe('viewer', {
        features: [
          { key: 'finance', earlyAccess: false },
          { key: 'finance.vendor_bills', earlyAccess: false },
        ],
      }),
    )
    await screen.findByRole('heading', { name: /BILL-0001/, level: 1 })
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull()
  })

  it('lists each payment in the history by who recorded it', async () => {
    const paid = (at: string, amount: string) =>
      ({ kind: 'payment_recorded', by: 'Tunde Bakare', at, note: null, amount }) as const
    renderBill(
      billFixture({
        status: 'paid',
        history: [
          paid('2026-12-20T09:00:00.000Z', '2000000.00'),
          paid('2026-12-21T09:00:00.000Z', '2214000.00'),
        ],
        can: { edit: false, send: false, void: false, pay: false, reversePayment: false },
      }),
    )
    const history = await screen.findByRole('region', { name: 'History' })
    expect(within(history).getAllByRole('listitem')).toHaveLength(2)
    expect(history).toHaveTextContent('Payment recorded by Tunde Bakare')
  })

  it('titles a payment reversal asked, closed and made in the history', async () => {
    const event = <K extends string>(kind: K, by: string, day: string) =>
      ({ kind, by, at: `2026-12-${day}T09:00:00.000Z`, note: null, amount: '2000000.00' }) as const
    renderBill(
      billFixture({
        status: 'approved',
        history: [
          event('payment_reversal_asked', 'Tunde Bakare', '21'),
          {
            ...event('payment_reversal_ended', 'Aisha Bello', '22'),
            note: 'The bank confirmed it.',
            ended: 'rejected',
          },
          event('payment_reversed', 'Olumide Bankole', '23'),
        ],
      }),
    )
    const history = await screen.findByRole('region', { name: 'History' })
    expect(history).toHaveTextContent('Payment reversal requested by Tunde Bakare')
    expect(history).toHaveTextContent('Payment reversal rejected by Aisha Bello')
    expect(history).toHaveTextContent('₦2,000,000.00')
    expect(history).toHaveTextContent('The bank confirmed it.')
    expect(history).toHaveTextContent('Payment reversed by Olumide Bankole')
  })

  it('says a bill that is gone is gone, and offers a retry for anything else', async () => {
    renderBill(new ORPCError('NOT_FOUND', { message: 'No' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This bill isn’t here.')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('offers Try again when it could not load', async () => {
    renderBill(new Error('network'))
    const retry = await screen.findByRole('button', { name: 'Try again' })
    route.get.mockResolvedValue(billFixture())
    await userEvent.click(retry)
    expect(await screen.findByRole('heading', { name: /BILL-0001/, level: 1 })).toBeVisible()
  })
})
