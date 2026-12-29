import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PoDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { PoPage } from './po-page'
import type { PoSearch } from './po-search'
import { grnFixture, pid, poFixture } from './procurement.fixture'

const t = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  get: vi.fn(),
  preview: vi.fn(),
  send: vi.fn(),
  close: vi.fn(),
  cancel: vi.fn(),
  reverse: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('./po-route', () => ({
  poRoute: { useSearch: () => t.search, useNavigate: () => t.navigate },
}))
vi.mock('./procurement-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./procurement-queries')>()),
  poQuery: (id: string) => ({ queryKey: ['t-po', id], queryFn: () => t.get(id), retry: false }),
  poPreviewQuery: (subject: { id: string }, total: string) => ({
    queryKey: ['t-preview', subject.id, total],
    queryFn: () => t.preview(total),
    retry: false,
  }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: {
    projects: {
      po: { send: t.send, close: t.close, cancel: t.cancel },
      goods: { reverse: t.reverse },
    },
  },
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({ children }: { children: ReactNode }) => <a href="/purchase-orders">{children}</a>,
}))

holdNetwork()

/** Partly received: 1,600 of 2,000 bags in, approved by Finance. */
function issued(): PoDetail {
  const base = poFixture()
  return poFixture({
    lines: base.lines.map((l) => ({ ...l, acceptedQuantity: '1600.000', leftQuantity: '400.000' })),
    status: 'partially_received',
    received: { accepted: '1600.000', of: '2000.000', unit: 'bag' },
    approvedBy: [{ name: 'Aisha Bello', at: '2026-11-25T16:40:00.000Z' }],
    approvalBasis: 'rule',
    approvedAt: '2026-11-25T16:40:00.000Z',
    can: {
      edit: false,
      send: false,
      cancelRequest: false,
      close: true,
      cancel: false,
      receive: true,
      download: true,
    },
  })
}

function renderPo(po: PoDetail, search: PoSearch = {}, me = testMe('project_manager')) {
  t.get.mockResolvedValue(po)
  t.search = search
  return renderWithMe(<PoPage poId={po.id} />, me)
}

beforeEach(() => {
  vi.clearAllMocks()
  t.navigate.mockResolvedValue(undefined)
  t.preview.mockResolvedValue({ needed: false })
})

describe('the purchase order page', () => {
  it('issues a draft at once when no rule applies, sending the version it shows', async () => {
    const po = poFixture({ total: '4200000.00' })
    t.send.mockResolvedValue({
      po: { ...po, status: 'approved' },
      outcome: 'approved',
      notice: 'PO-0007 issued',
    })
    renderPo(po)

    expect(await screen.findByRole('heading', { name: 'PO-0007', level: 1 })).toBeVisible()
    expect(screen.getByText('Draft')).toBeVisible()
    expect(await screen.findByText(/No approval needed at this amount/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Issue PO' }))
    expect(t.send).toHaveBeenCalledWith({ id: po.id, expectedVersion: 1 })
  })

  it('asks Why? before sending a draft a rule applies to, and names who approves', async () => {
    t.preview.mockResolvedValue({
      needed: true,
      chain: 'Needs approval by Finance, then Owner.',
      policy: '',
      blocked: null,
      proceedsWithoutApprover: false,
      pendingRequestId: null,
    })
    renderPo(poFixture())

    await userEvent.click(await screen.findByRole('button', { name: 'Send for approval' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('Needs approval by Finance, then Owner.')).toBeVisible()
    expect(within(sheet).getByLabelText('Why?')).toBeInTheDocument()
    expect(t.send).not.toHaveBeenCalled()
  })

  it('while it waits, says who decides and that whoever drafted it cannot approve it', async () => {
    renderPo(poFixture({ waiting: { requestId: pid(9), waitingOn: 'Finance' } }))

    expect((await screen.findAllByText('Waiting for approval by Finance')).length).toBe(2)
    expect(screen.getByText(/Whoever drafted or changed this PO can't approve it/)).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /Issue PO|Send for approval/ }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  const waiting = { requestId: pid(9), waitingOn: 'Finance' }
  const noActions = {
    edit: false,
    send: false,
    close: false,
    cancel: false,
    receive: false,
    download: false,
  }

  it('does not offer Cancel request on a waiting PO to someone the server says may not cancel it', async () => {
    // May cancel a PO (projects edit) but isn't who sent this request.
    renderPo(poFixture({ waiting, can: { ...noActions, cancel: true, cancelRequest: false } }))
    await screen.findAllByText('Waiting for approval by Finance')
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
  })

  it('offers Cancel request on a waiting PO to the person the server says may cancel it', async () => {
    renderPo(poFixture({ waiting, can: { ...noActions, cancelRequest: true } }))
    expect(await screen.findByRole('button', { name: 'Cancel request' })).toBeEnabled()
  })

  it('shows a rejection with its comment and offers Send again', async () => {
    renderPo(
      poFixture({
        lastDecision: {
          outcome: 'rejected',
          by: 'Aisha Bello',
          comment: 'Use Lekki Building Supplies',
          at: '2026-11-25T10:00:00.000Z',
        },
      }),
    )
    expect(await screen.findByText(/Rejected by Aisha Bello on 25 Nov 2026/)).toBeVisible()
    expect(screen.getAllByText('“Use Lekki Building Supplies”').length).toBeGreaterThan(0)
    expect(await screen.findByRole('button', { name: 'Send again' })).toBeEnabled()
  })

  it('gives a PO expecting goods Receive goods, Download PDF and ⋯ Close PO', async () => {
    renderPo(issued())
    expect(await screen.findByRole('link', { name: 'Receive goods' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'More actions' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('leaves Receive goods out for someone who may not receive, or once all has arrived', async () => {
    const po = issued()
    renderPo({ ...po, can: { ...po.can, receive: false } })
    expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Receive goods' })).not.toBeInTheDocument()
  })

  it('shows what approved bills took as Billed, or With Finance without vendor bills', async () => {
    const po = issued()
    renderPo({
      ...po,
      billed: {
        amount: '5880000.00',
        lines: [{ purchaseOrderLineId: pid(1), quantity: '1200.000' }],
      },
    })
    expect(await screen.findByText('1,200 of 2,000 bags')).toBeVisible()
    expect(screen.getByText('₦5,880,000 before VAT')).toBeVisible()
  })

  it('says when everything received is billed, and offers no Record bill then', async () => {
    const po = issued()
    renderPo(
      {
        ...po,
        billed: {
          amount: '15680000.00',
          lines: [{ purchaseOrderLineId: pid(701), quantity: '1600.000' }],
        },
      },
      {},
      testMe('finance', {
        features: [
          { key: 'finance', earlyAccess: false },
          { key: 'finance.vendor_bills', earlyAccess: false },
        ],
      }),
    )
    expect(
      await screen.findByText(`Everything received on ${po.reference} is billed`),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'See bills' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }))
    expect(await screen.findByRole('menuitem', { name: 'Close PO' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Record bill' })).toBeNull()
  })

  it('offers ⋯ Record bill to Finance create with vendor bills on, opening New bill from the PO', async () => {
    const po = { ...issued(), billed: { amount: '0.00', lines: [] } }
    renderPo(
      po,
      {},
      testMe('finance', {
        features: [
          { key: 'finance', earlyAccess: false },
          { key: 'finance.vendor_bills', earlyAccess: false },
        ],
      }),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Record bill' }))
    expect(t.navigate).toHaveBeenCalledWith({
      to: '/finance/bills/{-$billId}',
      params: { billId: 'new' },
      search: { entity: po.entity.id, po: po.id },
    })
  })

  it('leaves Record bill out without Finance create', async () => {
    renderPo({ ...issued(), billed: { amount: '0.00', lines: [] } })
    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }))
    expect(await screen.findByRole('menuitem', { name: 'Close PO' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Record bill' })).toBeNull()
  })

  it('lists deliveries, and opens one with its lines, how it arrived and Reverse', async () => {
    const po = { ...issued(), receipts: [grnFixture()], receiptsTotal: 1 }
    renderPo(po)
    const row = await screen.findByRole('button', { name: /^GRN-0003/ })
    expect(row).toHaveTextContent('1,180 bags accepted · 20 rejected')
    expect(row).toHaveTextContent('Halima Yusuf · Saved offline · synced 18:02')
    await userEvent.click(row)
    expect(t.navigate).toHaveBeenCalledWith({ search: { grn: pid(30) } })
  })

  it('reverses a delivery after asking why, from its sheet', async () => {
    const receipt = grnFixture()
    t.reverse.mockResolvedValue({ receipt: { ...receipt, reversed: {} }, po: {} })
    renderPo({ ...issued(), receipts: [receipt], receiptsTotal: 1 }, { grn: receipt.id })

    const sheet = await screen.findByRole('dialog', { name: 'GRN-0003' })
    expect(within(sheet).getByText('Rejected 20 bags · Damaged · Torn bags')).toBeVisible()
    expect(within(sheet).getByText('Saved offline · synced 18:02')).toBeVisible()
    await userEvent.click(within(sheet).getByRole('button', { name: 'More actions for GRN-0003' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reverse' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Reverse GRN-0003?' })
    await userEvent.type(within(ask).getByLabelText('Reason'), 'Entered on the wrong PO')
    await userEvent.click(within(ask).getByRole('button', { name: 'Reverse delivery' }))
    await waitFor(() =>
      expect(t.reverse).toHaveBeenCalledWith({ id: receipt.id, reason: 'Entered on the wrong PO' }),
    )
  })

  it('shows a reversed delivery struck through, with who reversed it and why', async () => {
    const receipt = grnFixture({
      reversed: { reason: 'Wrong PO', by: { name: 'Kunle Ojo' }, at: '2026-12-04T09:00:00.000Z' },
      can: { reverse: true },
    })
    renderPo({ ...issued(), receipts: [receipt], receiptsTotal: 1 }, { grn: receipt.id })
    const sheet = await screen.findByRole('dialog', { name: 'GRN-0003' })
    expect(within(sheet).getByText('Reversed by Kunle Ojo on 4 Dec · “Wrong PO”')).toBeVisible()
    expect(within(sheet).queryByRole('button', { name: /More actions/ })).not.toBeInTheDocument()
  })

  it('asks why before closing an issued PO', async () => {
    const po = issued()
    t.close.mockResolvedValue({ ...po, status: 'closed' })
    renderPo(po, { dialog: 'close' })

    const dialog = await screen.findByRole('alertdialog', { name: 'Close PO-0007?' })
    expect(within(dialog).getByText(/The 400 bags not delivered stop counting/)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close PO' }))
    expect(await within(dialog).findByText('Say why, e.g. 10 torn bags not replaced')).toBeVisible()
    expect(t.close).not.toHaveBeenCalled()

    await userEvent.type(within(dialog).getByLabelText('Reason'), '10 torn bags not replaced')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close PO' }))
    await waitFor(() =>
      expect(t.close).toHaveBeenCalledWith({ id: po.id, reason: '10 torn bags not replaced' }),
    )
  })
})
