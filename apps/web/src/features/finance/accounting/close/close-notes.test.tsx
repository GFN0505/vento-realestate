import { render, screen } from '@testing-library/react'
import type { WaitingJournal } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { checklist, REQUEST } from './close.fixture'
import { CloseNotes } from './close-notes'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params }: { children: ReactNode; to: string; params?: unknown }) => (
    <a href={to} data-params={JSON.stringify(params)}>
      {children}
    </a>
  ),
}))

// The checklist's waiting notes with bills (Finance slice 8): a bill waiting for approval in the
// month says locking expires its request and opens the bill; journals keep their own sentence.

const BILL = '01900000-0000-7000-8000-0000000b0004'

const bill: WaitingJournal = {
  kind: 'bill',
  on: '2026-11-28',
  description: 'Bill BILL-0004 · BUA Distributors Ltd',
  requestId: REQUEST,
  draftId: null,
  entryId: null,
  billId: BILL,
  billNumber: 'BILL-0004',
}

const journal: WaitingJournal = {
  kind: 'post',
  on: '2026-11-20',
  description: 'Site fuel accrual',
  requestId: '01900000-0000-7000-8000-0000000000ab',
  draftId: '01900000-0000-7000-8000-0000000000ac',
  entryId: null,
}

describe('waiting for approval on the checklist', () => {
  it('a waiting bill says locking expires its request, and opens the bill', () => {
    render(<CloseNotes checklist={checklist({ waiting: [bill] })} />)
    expect(screen.getByRole('heading', { name: 'Bills waiting for approval' })).toBeDefined()
    const item = screen.getByRole('listitem')
    expect(item.textContent).toBe(
      "BILL-0004 is waiting for approval and dated 28 Nov. If it's approved after the lock, its request expires and the bill goes back to draft.",
    )
    const link = screen.getByRole('link', { name: 'BILL-0004' })
    expect(link.getAttribute('href')).toBe('/finance/bills/{-$billId}')
    expect(JSON.parse(link.getAttribute('data-params') ?? '{}')).toEqual({ billId: BILL })
    // Only bills wait: no journals sentence.
    expect(screen.queryByText(/journal/)).toBeNull()
  })

  it('a payment reversal waiting reads as a bills row, opens the bill and says it expires', () => {
    const reversal: WaitingJournal = {
      ...bill,
      kind: 'payment_reversal',
      on: '2026-11-12',
      description: 'Reversal of payment on BILL-0004',
    }
    render(<CloseNotes checklist={checklist({ waiting: [reversal] })} />)
    expect(screen.getByRole('heading', { name: 'Bills waiting for approval' })).toBeDefined()
    expect(screen.getByRole('listitem').textContent).toBe(
      "BILL-0004 · a reversal of its 12 Nov payment is waiting for approval. It posts on the day it's approved, so if that's after the lock, its request expires; ask again next month.",
    )
    expect(screen.getByRole('link', { name: 'BILL-0004' })).toBeDefined()
    expect(screen.queryByText(/journal/)).toBeNull()
  })

  it('a WHT remittance’s reversal waiting has its own row, opening the request', () => {
    const remittance: WaitingJournal = {
      ...journal,
      kind: 'remittance_reversal',
      on: '2026-11-15',
      description: 'Reverse November 2026 WHT to the NRS',
      draftId: null,
    }
    render(<CloseNotes checklist={checklist({ waiting: [remittance] })} />)
    expect(screen.getByRole('heading', { name: 'Waiting for approval' })).toBeDefined()
    expect(screen.getByRole('listitem').textContent).toBe(
      'Reverse November 2026 WHT to the NRS · paid 15 Nov. It posts on the day it’s approved, so if that’s after the lock, its request expires; ask again next month.',
    )
    expect(
      screen
        .getByRole('link', { name: 'Reverse November 2026 WHT to the NRS' })
        .getAttribute('href'),
    ).toBe('/approvals')
    // Not a journal: no journals sentence.
    expect(screen.queryByText(/journal/)).toBeNull()
  })

  it('with journals too, the journals sentence counts journals only', () => {
    render(<CloseNotes checklist={checklist({ waiting: [journal, bill] })} />)
    expect(screen.getByRole('heading', { name: 'Waiting for approval' })).toBeDefined()
    expect(
      screen.getByText(
        "1 journal dated in November 2026 is waiting for approval. If it's approved after the lock, it expires.",
      ),
    ).toBeDefined()
    expect(screen.getByRole('link', { name: 'Site fuel accrual' }).getAttribute('href')).toBe(
      '/approvals',
    )
  })

  it('counts only journals beyond the shown rows, never the bills among them', () => {
    render(
      <CloseNotes
        checklist={checklist({ waiting: [bill], waitingMore: 3, waitingMoreBills: 2 })}
      />,
    )
    expect(
      screen.getByText(
        "1 journal dated in November 2026 is waiting for approval. If it's approved after the lock, it expires.",
      ),
    ).toBeDefined()
    expect(screen.getByText('and 3 more')).toBeDefined()
  })

  it('says nothing about journals when every row beyond the shown ones is a bill', () => {
    render(
      <CloseNotes
        checklist={checklist({ waiting: [bill], waitingMore: 2, waitingMoreBills: 2 })}
      />,
    )
    expect(screen.queryByText(/journal/)).toBeNull()
  })
})
