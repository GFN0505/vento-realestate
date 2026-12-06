import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PoDetail } from '@vento/shared'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { testMe } from '@/test/me'
import { renderWithMe } from '@/test/render-with-me'
import { PoPage } from './po-page'
import type { PoSearch } from './po-search'
import { pid, poFixture } from './procurement.fixture'

const t = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  get: vi.fn(),
  preview: vi.fn(),
  send: vi.fn(),
  close: vi.fn(),
  cancel: vi.fn(),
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
  client: { projects: { po: { send: t.send, close: t.close, cancel: t.cancel } } },
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({ children }: { children: ReactNode }) => <a href="/purchase-orders">{children}</a>,
}))

holdNetwork()

/** Partly received: 1,600 of 2,000 bags in, approved by Finance. */
function issued(): PoDetail {
  return poFixture({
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

function renderPo(po: PoDetail, search: PoSearch = {}) {
  t.get.mockResolvedValue(po)
  t.search = search
  return renderWithMe(<PoPage poId={po.id} />, testMe('project_manager'))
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

  it('gives an issued PO Download PDF and ⋯ Close PO, but no Receive goods until it ships', async () => {
    renderPo(issued())
    expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'More actions' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Receive goods/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('asks why before closing an issued PO', async () => {
    const po = issued()
    t.close.mockResolvedValue({ ...po, status: 'closed' })
    renderPo(po, { dialog: 'close' })

    const dialog = await screen.findByRole('alertdialog', { name: 'Close PO-0007?' })
    expect(within(dialog).getByText(/The 400 bag not delivered stop counting/)).toBeVisible()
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
