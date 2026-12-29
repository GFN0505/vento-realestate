import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ApprovalRequestDetail, Bill, PreviewApprovalOutput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { BILL, billFixture } from './bill.fixture'
import { BillPage } from './bill-page'
import { VoidBillSheet } from './void-bill-sheet'

// The states of an approved bill's void (decision 0082): the history rows, the request's link,
// cancelling it, and the sheet when nobody can approve or the server says one already waits.

const route = vi.hoisted(() => ({ navigate: vi.fn(), get: vi.fn() }))
const api = vi.hoisted(() => ({ void: vi.fn(), cancel: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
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
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { finance: { bills: { void: api.void } }, approvals: { cancel: api.cancel } },
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({ children, search }: { children: ReactNode; search?: unknown }) => (
    <a href="/x" data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const FINANCE = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.vendor_bills', earlyAccess: false },
  ],
})
const REQUEST = '0193a000-0000-7000-8000-000000000c02'
const AT = '2026-12-29T10:00:00.000Z'

const asked = billFixture({
  status: 'approved',
  voidWaiting: { requestId: REQUEST, by: 'Tunde Bakare', reason: 'Wrong PO', waitingFor: 'Owner' },
  history: [
    { kind: 'void_asked', by: 'Ada Eze', at: AT, note: null },
    { kind: 'void_ended', by: 'Aisha Bello', at: AT, note: null },
    { kind: 'void_asked', by: 'Tunde Bakare', at: AT, note: null },
  ],
  can: { edit: false, send: false, void: false, pay: false, reversePayment: false },
})

const request = (isOwn: boolean) => (queryClient: QueryClient) =>
  queryClient.setQueryData(orpc.approvals.get.queryOptions({ input: { id: REQUEST } }).queryKey, {
    status: 'pending',
    canCancel: isOwn,
    isOwn,
  } as unknown as ApprovalRequestDetail)

function renderPage(bill: Bill, seed: (queryClient: QueryClient) => void) {
  route.get.mockResolvedValue(bill)
  return renderWithMe(<BillPage billId={BILL} />, FINANCE, undefined, seed)
}

describe('an approved bill whose void waits', () => {
  it('lists the asks and the closed request in History, with the current step', async () => {
    renderPage(asked, request(false))
    const history = await screen.findByRole('region', { name: 'History' })
    expect(history).toHaveTextContent('Void waiting for Owner')
    expect(history).toHaveTextContent('Void requested by Tunde Bakare')
    expect(history).toHaveTextContent('Void request closed by Aisha Bello')
    expect(history).toHaveTextContent('Void requested by Ada Eze')
  })

  it('links the asker to their own requests, and others to the request', async () => {
    const { unmount } = renderPage(asked, request(true))
    const own = await screen.findByRole('link', { name: 'See the request' })
    await waitFor(() => expect(own.dataset.search).toContain('"tab":"mine"'))
    unmount()
    renderPage(asked, request(false))
    const other = await screen.findByRole('link', { name: 'See the request' })
    expect(other.dataset.search).toBe(JSON.stringify({ id: REQUEST }))
  })

  it('cancels the request from the bill', async () => {
    api.cancel.mockResolvedValue({ notice: 'Request cancelled' })
    renderPage(asked, request(true))
    const banner = await screen.findByRole('region', { name: 'Void' })
    await userEvent.click(within(banner).getByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith({ id: REQUEST }))
    expect(toasts.success).toHaveBeenCalled()
  })
})

const approved = billFixture({
  status: 'approved',
  can: { edit: false, send: false, void: true, pay: false, reversePayment: false },
})

const preview = (blocked: string) => (queryClient: QueryClient) =>
  queryClient.setQueryData(
    orpc.approvals.preview.queryOptions({
      input: {
        actionKey: 'finance.bill.void',
        subject: { type: 'vendor_bill', id: approved.id },
        entityId: approved.entityId,
        ngnAmount: approved.total,
      },
    }).queryKey,
    {
      needed: true,
      chain: '',
      policy: '',
      blocked,
      proceedsWithoutApprover: false,
      pendingRequestId: null,
    } as PreviewApprovalOutput,
  )

describe('the void sheet on an approved bill', () => {
  it('holds Send for approval when there is no rule, and says so', async () => {
    const why = 'Voiding an approved bill needs a rule. Ask an owner to add one.'
    renderWithMe(
      <VoidBillSheet open bill={approved} onClose={vi.fn()} />,
      FINANCE,
      undefined,
      preview(why),
    )
    expect(await screen.findByText(why)).toBeVisible()
    const send = screen.getByRole('button', { name: 'Send for approval' })
    expect(send).toBeDisabled()
    expect(send).toHaveAccessibleDescription(why)
  })
})

describe('the void note by who reads it, and how a void ended', () => {
  const decider = (queryClient: QueryClient) =>
    queryClient.setQueryData(orpc.approvals.get.queryOptions({ input: { id: REQUEST } }).queryKey, {
      status: 'pending',
      canCancel: false,
      canDecide: true,
      isOwn: false,
    } as unknown as ApprovalRequestDetail)

  it('offers whoever may decide it Review void, without the asker’s note', async () => {
    renderPage(asked, decider)
    const banner = await screen.findByRole('region', { name: 'Void' })
    await waitFor(() => expect(banner).toHaveTextContent('Void waiting for your approval'))
    expect(within(banner).getByRole('link', { name: 'Review void' })).toBeVisible()
    expect(within(banner).queryByRole('link', { name: 'See the request' })).toBeNull()
    expect(banner).not.toHaveTextContent('Whoever asked can’t approve it.')
  })

  it('shows the asker that they can’t approve it', async () => {
    renderPage(asked, request(true))
    const banner = await screen.findByRole('region', { name: 'Void' })
    await waitFor(() => expect(banner).toHaveTextContent('Whoever asked can’t approve it.'))
  })

  it('gives someone who can’t open Approvals no link', async () => {
    route.get.mockResolvedValue(asked)
    renderWithMe(<BillPage billId={BILL} />, testMe('viewer'), undefined, request(false))
    const banner = await screen.findByRole('region', { name: 'Void' })
    expect(banner).toHaveTextContent('Requested by Tunde Bakare · “Wrong PO”')
    expect(within(banner).queryByRole('link')).toBeNull()
  })

  it('puts focus on the title after Cancel request', async () => {
    api.cancel.mockResolvedValue({ notice: 'Request cancelled' })
    route.get.mockResolvedValue(asked)
    // The shell's <main> holds the page, as in the app.
    renderWithMe(
      <main>
        <BillPage billId={BILL} />
      </main>,
      FINANCE,
      undefined,
      request(true),
    )
    const banner = await screen.findByRole('region', { name: 'Void' })
    await userEvent.click(within(banner).getByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it.each([
    [
      { kind: 'rejected', by: 'Aisha Bello', note: 'The PO is right' },
      'Void rejected by Aisha Bello · “The PO is right”',
    ],
    [{ kind: 'expired', by: null, note: null }, 'The void request expired'],
    [
      { kind: 'stale', by: null, note: 'BILL-0001 changed after this void was asked.' },
      "The void request couldn't run · “BILL-0001 changed after this void was asked.”",
    ],
  ] as const)('says how a void ended: %o', async (voidEnded, words) => {
    renderPage({ ...approved, voidEnded: { ...voidEnded } }, () => {})
    const note = await screen.findByText(words.split(' · ')[0] ?? '')
    const box = note.closest('[role="status"]')
    expect(box).toHaveTextContent(words)
    expect(box).toHaveTextContent('The bill stays approved and in the books.')
  })

  it('drops ?sheet=void while the void waits, saying why', async () => {
    route.get.mockResolvedValue(asked)
    renderWithMe(<BillPage billId={BILL} sheet="void" />, FINANCE, undefined, request(false))
    await screen.findByRole('region', { name: 'Void' })
    await waitFor(() => expect(route.navigate).toHaveBeenCalled())
    expect(toasts.info).toHaveBeenCalledWith(
      `A void of ${asked.number} is already waiting for approval. See the request on the bill.`,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
