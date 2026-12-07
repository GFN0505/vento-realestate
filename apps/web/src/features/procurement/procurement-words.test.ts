import { describe, expect, it } from 'vitest'
import { cancelWords, closeWords } from './po-dialogs'
import { poEvents } from './po-history'
import { vatLabel } from './po-lines-table'
import { poStep } from './po-steps'
import { pid, poFixture, requestFixture } from './procurement.fixture'
import {
  deliverByCell,
  estimateText,
  goesToText,
  leftAtText,
  poHeaderStatus,
  poLinesSummary,
  poStatus,
  posCountLine,
  posPageLine,
  receivedText,
  requestState,
  requestSummary,
} from './procurement-words'

describe("Purchasing's words", () => {
  it('reads a draft waiting for approval as waiting, and names who decides on the PO page', () => {
    const waiting = {
      status: 'draft' as const,
      waiting: { requestId: pid(9), waitingOn: 'Finance' },
    }
    expect(poStatus(waiting)).toEqual({ label: 'Waiting for approval', tone: 'amber' })
    expect(poHeaderStatus(waiting)).toEqual({
      label: 'Waiting for approval by Finance',
      tone: 'amber',
    })
    expect(poHeaderStatus({ status: 'approved', waiting: null })).toEqual({
      label: 'Approved · awaiting delivery',
      tone: 'blue',
    })
    expect(poStatus({ status: 'cancelled', waiting: null }).tone).toBe('rose')
  })

  it('sums up lines and what has arrived, with the unit plural as people say it', () => {
    expect(poLinesSummary(poFixture())).toBe('2,000 bag cement 42.5R')
    expect(poLinesSummary(poFixture({ lineCount: 3 }))).toBe('2,000 bag cement 42.5R + 2 more')
    expect(receivedText({ accepted: '1200.000', of: '2000.000', unit: 'bag' })).toBe(
      '1,200 of 2,000 bags',
    )
    expect(receivedText(null)).toBeNull()
    expect(vatLabel('7.5000')).toBe('VAT 7.5%')
    expect(vatLabel('10.0000')).toBe('VAT 10%')
  })

  it('says where a request stands', () => {
    const r = requestFixture()
    expect(requestSummary(r)).toBe('2,000 bags cement 42.5R + 1 more')
    expect(requestState(r)).toEqual({ label: 'Waiting for a PO', tone: 'amber' })
    const onPo = { poId: pid(700), reference: 'PO-0007' }
    const ordered = requestFixture({
      status: 'ordered',
      lines: r.lines.map((l) => ({ ...l, onPo })),
    })
    expect(requestState(ordered)).toEqual({ label: 'On PO-0007', tone: 'blue' })
    expect(
      requestState({ ...r, lines: [{ ...r.lines[0], onPo } as never, r.lines[1] as never] }),
    ).toEqual({
      label: 'Partly on a PO',
      tone: 'amber',
    })
  })

  it('writes the estimate, who it goes to and what the BoQ has left', () => {
    expect(estimateText('17200000.00', 1)).toBe(
      'Estimate at BoQ rates: ₦17,200,000 + 1 line not in the BoQ',
    )
    expect(estimateText('17200000.00', 0)).toBe('Estimate at BoQ rates: ₦17,200,000')
    expect(goesToText(['Kunle Ojo'])).toBe('Goes to Kunle Ojo to order.')
    expect(goesToText(['Kunle Ojo', 'Ada Obi', 'Funmi Ade'])).toBe(
      'Goes to Kunle Ojo, Ada Obi and Funmi Ade to order.',
    )
    expect(goesToText([])).toBeNull()
    expect(leftAtText('12400.000', 'bag', '8600.00')).toBe('12,400 bags left at ₦8,600')
    expect(leftAtText('-400.000', 'bag', '8600.00')).toBe('400 bags over the BoQ at ₦8,600')
    expect(leftAtText(null, 'roll', null)).toBe('Not in the BoQ')
  })
})

describe('A purchase order’s page', () => {
  it('puts the order on the right step, and shows none once cancelled', () => {
    expect(poStep(poFixture())).toEqual({ current: 1, done: 1 })
    expect(poStep(poFixture({ request: null }))).toEqual({ current: 1, done: 0 })
    expect(poStep(poFixture({ status: 'approved' }))).toEqual({ current: 2, done: 2 })
    expect(poStep(poFixture({ status: 'received' }))).toEqual({ current: 3, done: 3 })
    expect(poStep(poFixture({ status: 'cancelled' }))).toBeNull()
  })

  it('tells the story newest first: approvals after the draft, with the rejection comment', () => {
    const po = poFixture({
      status: 'approved',
      lastDecision: {
        outcome: 'rejected',
        by: 'Aisha Bello',
        comment: 'Use Lekki Building Supplies',
        at: '2026-11-24T10:00:00.000Z',
      },
      approvedBy: [
        { name: 'Aisha Bello', at: '2026-11-25T16:40:00.000Z' },
        { name: 'Olumide Bankole', at: '2026-11-26T09:12:00.000Z' },
      ],
      approvalBasis: 'rule',
      approvedAt: '2026-11-26T09:12:00.000Z',
    })
    expect(poEvents(po).map((e) => e.title)).toEqual([
      'Approved by Olumide Bankole',
      'Approved by Aisha Bello',
      'Rejected by Aisha Bello',
      'Drafted by Kunle Ojo',
    ])
    expect(poEvents(po)[2]?.detail).toBe('“Use Lekki Building Supplies”')
  })

  it('says what closing releases and what cancelling takes with it', () => {
    expect(closeWords({ received: { accepted: '1600.000', of: '2000.000', unit: 'bag' } })).toBe(
      'The 400 bags not delivered stop counting as committed cost. Raise another PO if you still need them.',
    )
    expect(closeWords({ received: null })).toMatch(/^Whatever hasn't been delivered/)
    expect(cancelWords(poFixture({ status: 'approved' }))).toBe(
      "Nothing has arrived, so the whole order is cancelled and no longer counts as committed cost. The prices it added to the material rates are withdrawn. MR-0012's items go back to waiting for a PO.",
    )
    expect(
      cancelWords(
        poFixture({ waiting: { requestId: pid(9), waitingOn: 'Finance' }, request: null }),
      ),
    ).toBe('The draft is cancelled. Its approval request is cancelled too.')
  })
})

describe('the Purchase orders page’s words', () => {
  const TODAY = '2026-12-05'
  const due = (
    status: 'approved' | 'partially_received' | 'received' | 'draft',
    deliverBy: string,
  ) => deliverByCell({ status, deliverBy }, TODAY)

  it('reads an open PO due today in amber, and a late one in rose with how late', () => {
    expect(due('approved', TODAY)).toEqual({ text: 'Due today', late: null, tone: 'amber' })
    expect(due('partially_received', '2026-12-04')).toEqual({
      text: '4 Dec',
      late: '1 day late',
      tone: 'rose',
    })
    expect(due('approved', '2026-11-28')).toMatchObject({ late: '7 days late', tone: 'rose' })
  })

  it('shows the plain date ahead or on a draft, and nothing once the PO is received', () => {
    expect(due('approved', '2026-12-09')).toEqual({ text: '9 Dec', late: null, tone: null })
    expect(due('draft', '2026-12-01')).toEqual({ text: '1 Dec', late: null, tone: null })
    expect(due('approved', '2027-01-04')?.text).toBe('4 Jan 2027')
    expect(due('received', '2026-12-01')).toBeNull()
  })

  it('counts purchase orders', () => {
    expect(posCountLine(1)).toBe('1 purchase order')
    expect(posCountLine(1240)).toBe('1,240 purchase orders')
    expect(posPageLine(7, 3)).toBe('7 purchase orders · 3 late')
    expect(posPageLine(7, 0)).toBe('7 purchase orders')
  })
})
