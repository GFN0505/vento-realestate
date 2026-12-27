import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EntryDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { entry } from '../journals.fixture'
import { entryLinesQuery, entryQuery } from '../journals-queries'
import { EntryPage } from './entry-page'

const navigate = vi.hoisted(() => vi.fn((_: unknown) => Promise.resolve()))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => navigate }),
  useRouter: () => ({ history: { location: { state: {} }, back: vi.fn() } }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()
beforeEach(() => navigate.mockClear())

const me = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.ledger', earlyAccess: true },
  ],
})

const manual = (reversal: EntryDetail['reversal']) =>
  entry({
    source: { type: 'manual_journal', event: 'posted', label: 'Manual journal', target: null },
    draftedBy: 'Tunde Ola',
    approvedBy: 'Aisha Bello',
    reversal,
  })

function open(e: EntryDetail) {
  return renderWithMe(<EntryPage id={e.id} page={1} entity={undefined} />, me, undefined, (qc) => {
    qc.setQueryData(entryQuery(e.id).queryKey, e)
    qc.setQueryData(entryLinesQuery(e.id, 1).queryKey, {
      items: [],
      page: 1,
      pageSize: 100,
      total: 0,
    })
  })
}

describe('Reverse journal on an entry', () => {
  it('offers Reverse journal in ⋯ when the server says it may be asked for', async () => {
    open(manual({ waitingRequestId: null, canReverse: true }))
    await userEvent.click(screen.getByRole('button', { name: 'Journal actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reverse journal' }))
    const patch = navigate.mock.calls[0]?.[0] as unknown as { search: (p: object) => object }
    expect(patch.search({ entity: 'x' })).toEqual({ entity: 'x', sheet: 'reverse' })
  })

  it('has no ⋯ when it may not be reversed', () => {
    open(manual({ waitingRequestId: null, canReverse: false }))
    expect(screen.queryByRole('button', { name: 'Journal actions' })).toBeNull()
  })

  it('says a reversal waits, with no ⋯ meanwhile', () => {
    open(manual({ waitingRequestId: '01900000-0000-7000-8000-0000000000aa', canReverse: false }))
    expect(screen.getByRole('status')).toHaveTextContent('Reversal waiting for approval')
    expect(screen.queryByRole('button', { name: 'Journal actions' })).toBeNull()
  })
})
