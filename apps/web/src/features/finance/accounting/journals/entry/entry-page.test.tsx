import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EntryDetail, EntryLine } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ENTRY_ID, entry, line, OTHER_ID, RECEIPT_ID } from '../journals.fixture'
import { entryLinesQuery, entryQuery } from '../journals-queries'
import { EntryPage } from './entry-page'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => navigate }),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({
    to,
    params,
    search: _,
    preload: __,
    ...rest
  }: {
    to: string
    params?: Record<string, string | undefined>
    search?: unknown
    preload?: string
    children: ReactNode
  }) => {
    const id = params && Object.values(params)[0]
    const base = to.replace(/\/\{-\$\w+\}|\/\$\w+/, '')
    return <a href={id ? `${base}/${id}` : base} {...rest} />
  },
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()
beforeEach(() => navigate.mockReset())

const me = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.ledger', earlyAccess: true },
  ],
})

const LINES: EntryLine[] = [
  line(),
  line({
    position: 2,
    account: { id: OTHER_ID, code: '2200', name: 'Buyer money held' },
    debit: '0.00',
    credit: '29750000.00',
    sale: { id: OTHER_ID, ref: 'SUB-0142', buyer: 'Adaeze Okonkwo', removed: false },
    project: { id: OTHER_ID, name: 'Victoria Gardens Phase 2' },
    bankAccount: null,
  }),
]

function open(e: EntryDetail, lines = LINES, page = 1, entity?: string) {
  return renderWithMe(<EntryPage id={e.id} page={page} entity={entity} />, me, undefined, (qc) => {
    qc.setQueryData(entryQuery(e.id).queryKey, e)
    qc.setQueryData(entryLinesQuery(e.id, page).queryKey, {
      items: lines,
      page,
      pageSize: 100,
      total: e.lineCount,
    })
  })
}

describe('Journal entry', () => {
  it('says who drafted a manual journal and who approved it, with its reason', () => {
    open(
      entry({
        source: { type: 'manual_journal', event: 'posted', label: 'Manual journal', target: null },
        postedBy: 'Tunde Ola',
        draftedBy: 'Tunde Ola',
        approvedBy: 'Aisha Bello',
        reason: 'Clearing a duplicate supplier bill',
      }),
    )
    expect(screen.getByText('Drafted by Tunde Ola · approved by Aisha Bello')).toBeVisible()
    expect(screen.queryByText('Approved by Aisha Bello')).toBeNull()
    expect(screen.getByText('Reason: Clearing a duplicate supplier bill')).toBeVisible()
  })

  it('says what it is, where it came from and who posted it', () => {
    open(entry())
    expect(screen.getByRole('heading', { level: 1, name: 'JE-0214 · 12 Dec 2026' })).toBeVisible()
    expect(screen.getByText('Balanced')).toBeVisible()
    expect(screen.getByText('From receipt RCT-0031')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open receipt' })).toHaveAttribute(
      'href',
      `/finance/receipts/${RECEIPT_ID}`,
    )
    expect(screen.getByText('Posted 12 Dec 2026, 10:41 by Aisha Bello')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Journals' })).toBeVisible()
  })

  it('lists the lines with their details and the totals', () => {
    open(entry())
    const table = screen.getByRole('table', { name: 'Lines of JE-0214' })
    const held = within(table).getByRole('row', { name: /Buyer money held/ })
    expect(held).toHaveTextContent('SUB-0142 · Adaeze Okonkwo')
    expect(held).toHaveTextContent('Victoria Gardens Phase 2')
    const total = within(table).getByRole('row', { name: /^Total/ })
    expect(total).toHaveTextContent('₦29,750,000.00₦29,750,000.00')
  })

  it('says a system entry was posted automatically, and an opening entry who approved it', () => {
    open(
      entry({
        postedBy: null,
        approvedBy: 'Olumide Bankole',
        source: {
          type: 'opening_balance',
          event: 'recorded',
          label: 'Opening balances',
          target: { kind: 'opening_balances', entityId: OTHER_ID },
        },
      }),
    )
    expect(screen.getByText('Posted automatically')).toBeVisible()
    expect(screen.getByText(/^Approved by Olumide Bankole/)).toBeVisible()
    // One link to the opening balances, on the approval line.
    expect(screen.getAllByRole('link', { name: 'Open opening balances' })).toHaveLength(1)
  })

  it('links each JE in the reversal sentences', () => {
    open(entry({ reversedBy: { id: OTHER_ID, number: 'JE-0230', on: '2027-01-09' } }))
    expect(screen.getByText('Reversed')).toBeVisible()
    expect(screen.getByRole('link', { name: 'JE-0230' })).toHaveAttribute(
      'href',
      `/finance/accounting/journals/${OTHER_ID}`,
    )
  })

  it('pages a long entry’s lines', async () => {
    open(entry({ lineCount: 10214 }))
    expect(screen.getByText('Lines 1–100 of 10,214')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    const patch = navigate.mock.calls[0]?.[0] as { search: (p: object) => object }
    expect(patch.search({ page: undefined })).toEqual({ page: 2 })
  })

  it('says when the entry is not in these books', () => {
    renderWithMe(<EntryPage id={ENTRY_ID} page={1} entity={undefined} />, me, undefined, (qc) => {
      const key = entryQuery(ENTRY_ID).queryKey
      // The server's NOT_FOUND, already answered: not asked again on mount.
      qc.setQueryDefaults(key, { retryOnMount: false })
      qc.getQueryCache()
        .build(qc, { queryKey: key })
        .setState({
          status: 'error',
          error: new ORPCError('NOT_FOUND'),
          errorUpdatedAt: Date.now(),
        })
    })
    const heading = screen.getByRole('heading', { level: 1, name: 'Entry not found' })
    expect(heading.parentElement).toHaveTextContent("This entry isn't in this company's books.")
  })

  it('is not found under another company’s address', () => {
    open(entry(), LINES, 1, OTHER_ID)
    expect(screen.getByRole('heading', { level: 1, name: 'Entry not found' })).toBeVisible()
    expect(screen.queryByText('Balanced')).toBeNull()
  })

  it('corrects a lines page past the end to the last page, replacing the address', () => {
    open(entry({ lineCount: 120 }), LINES, 9)
    const patch = navigate.mock.calls[0]?.[0] as {
      search: (p: object) => object
      replace: boolean
    }
    expect(patch.replace).toBe(true)
    expect(patch.search({ page: 9 })).toEqual({ page: 2 })
    expect(screen.queryByText(/^Lines 801/)).toBeNull()
  })

  it('names the page while it loads', () => {
    renderWithMe(<EntryPage id={ENTRY_ID} page={1} entity={undefined} />, me)
    expect(screen.getByRole('heading', { level: 1, name: 'Journal entry' })).toBeInTheDocument()
  })
})
