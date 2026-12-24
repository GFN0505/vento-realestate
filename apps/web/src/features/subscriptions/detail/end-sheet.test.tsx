import { ORPCError } from '@orpc/client'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EndQuote, PreviewApprovalOutput, SubscriptionDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { EndSubscriptionSheet } from './end-sheet'
import { subscriptionFixture } from './subscription.fixture'
import { endQuoteQuery } from './use-end'

const api = vi.hoisted(() => ({ end: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: { ...real.client, sales: { subscriptions: { end: api.end } } },
  }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T10:00:00+01:00') })
  api.end.mockReset()
  toast.success.mockReset()
})

const tunde = subscriptionFixture({
  number: 'SUB-0098',
  buyer: { id: '01900000-0000-7000-8000-0000000000b9', name: 'Tunde Bakare', emailMasked: null },
  project: { id: '01900000-0000-7000-8000-0000000000d9', name: 'Lekki Pearl' },
  unit: { id: '01900000-0000-7000-8000-0000000000c9', number: 'C-09' },
  subscribedOn: '2026-01-10',
  can: { cancel: true, markDefaulted: true },
})

const refund = {
  received: '42600000.00',
  currency: 'NGN' as const,
  receivedNgn: '42600000.00',
  termsPercent: '15.00',
  clause: '9.2',
  kept: '6390000.00',
  due: '36210000.00',
  termsKept: '6390000.00',
  changeReason: null,
}

const defaultQuote: EndQuote = {
  kind: 'defaulted',
  version: 7,
  received: '42600000.00',
  currency: 'NGN',
  receivedNgn: '42600000.00',
  receiptCount: 8,
  quote: refund,
  can: { atOnce: false, needsApproval: true },
  blockers: [],
  unit: { number: 'C-09', listPriceNow: '96000000.00' },
  effects: [
    "C-09 becomes available at today's list price, ₦96,000,000.00.",
    'Unpaid instalments stop.',
  ],
}

const chain: PreviewApprovalOutput = {
  needed: true,
  chain: 'Needs approval by Finance, then Owner.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

function open(
  q: EndQuote = defaultQuote,
  s: SubscriptionDetail = tunde,
  role: 'sales' | 'finance' | 'owner' = 'sales',
  preview: PreviewApprovalOutput = chain,
) {
  const onClose = vi.fn()
  renderWithMe(
    <EndSubscriptionSheet open s={s} kind={q.kind} onClose={onClose} />,
    testMe(role),
    undefined,
    (qc) => {
      qc.setQueryData(endQuoteQuery(s.id, q.kind).queryKey, q)
      qc.setQueryData(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: 'sales.subscription.end',
            subject: { type: 'subscription', id: s.id },
            entityId: s.entityId,
            ngnAmount: q.receivedNgn,
          },
        }).queryKey,
        preview,
      )
    },
  )
  return onClose
}

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

describe('Mark as defaulted with money received', () => {
  it('shows the frozen refund and sends it for approval with what it showed', async () => {
    api.end.mockResolvedValue({
      subscription: tunde,
      outcome: 'sent_for_approval',
      notice: 'Sent to Aisha Bello for approval',
      requestId: '01900000-0000-7000-8000-0000000000f1',
    })
    const onClose = open()
    const card = screen.getByRole('region', { name: 'Refund' })
    expect(card).toHaveTextContent('Received8 payments₦42,600,000.00')
    expect(card).toHaveTextContent('Clause 9.2 · 15% kept')
    expect(card).toHaveTextContent('− ₦6,390,000.00')
    expect(card).toHaveTextContent('Refund due₦36,210,000.00')
    expect(screen.getByText('Needs approval by Finance, then Owner. Nothing changes until then.'))
    expect(screen.getByRole('radio', { name: 'Missed payments' })).toBeChecked()
    await user().type(screen.getByLabelText(/^Why\?/), 'Unreachable since October')
    await user().click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(api.end).toHaveBeenCalledWith({
      subscriptionId: tunde.id,
      expectedVersion: 7,
      kind: 'defaulted',
      reason: 'missed_payments',
      note: 'Unreachable since October',
      effectiveOn: '2026-12-20',
      expectedReceived: '42600000.00',
      keptOverride: null,
    })
    expect(toast.success).toHaveBeenCalledWith('Sent to Aisha Bello for approval')
    expect(onClose).toHaveBeenCalled()
  })

  it('asks why before sending, at the field', async () => {
    open()
    await user().click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(screen.getByText('Say why, in a few words')).toBeVisible()
    expect(api.end).not.toHaveBeenCalled()
  })

  it('changes the deduction with a reason, and the refund moves as it’s typed', async () => {
    api.end.mockResolvedValue({
      subscription: tunde,
      outcome: 'sent_for_approval',
      notice: 'Sent to Aisha Bello for approval',
      requestId: null,
    })
    open()
    await user().click(screen.getByRole('button', { name: 'Change deduction' }))
    const amount = screen.getByLabelText('Amount to keep')
    await user().clear(amount)
    await user().type(amount, '5000000')
    const card = screen.getByRole('region', { name: 'Refund' })
    expect(card).toHaveTextContent('Refund due₦37,600,000.00')
    expect(card).toHaveTextContent('Changed · terms: clause 9.2 · 15%, ₦6,390,000.00')
    await user().type(screen.getByLabelText('Note for approvers'), 'Signed before clause 9.2')
    await user().type(screen.getByLabelText(/^Why\?/), 'Unreachable since October')
    await user().click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(api.end.mock.calls[0]?.[0].keptOverride).toEqual({
      amount: '5000000.00',
      reason: 'Signed before clause 9.2',
    })
  })

  // Click-through, Sales slice 7 PR 8: "What happens" once kept the terms' refund line while
  // Change deduction moved the card, so the sheet stated two refunds.
  it('keeps What happens in step with a changed deduction', async () => {
    const withRefundLine: EndQuote = {
      ...defaultQuote,
      effects: [
        ...defaultQuote.effects,
        'A refund of ₦36,210,000.00 is recorded for Finance to pay.',
      ],
    }
    open(withRefundLine)
    await user().click(screen.getByRole('button', { name: 'Change deduction' }))
    const amount = screen.getByLabelText('Amount to keep')
    await user().clear(amount)
    await user().type(amount, '5000000')
    expect(screen.getByRole('region', { name: 'Refund' })).toHaveTextContent(
      'Refund due₦37,600,000.00',
    )
    expect(
      screen.queryByText('A refund of ₦36,210,000.00 is recorded for Finance to pay.'),
    ).not.toBeInTheDocument()
  })

  it('says a payment landed, keeps what was typed and asks again on the new figure', async () => {
    api.end.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message:
          'A payment landed on SUB-0098 while you were here. Check the refund and send for approval.',
        data: { reason: 'money_received' },
      }),
    )
    open()
    await user().type(screen.getByLabelText(/^Why\?/), 'Unreachable since October')
    await user().click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(
      await screen.findByText(/A payment landed on SUB-0098 while you were here/),
    ).toBeVisible()
    expect(screen.getByLabelText(/^Why\?/)).toHaveValue('Unreachable since October')
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeEnabled()
  })

  it('says when the project has no refund terms', () => {
    open({
      ...defaultQuote,
      quote: { ...refund, termsPercent: '0.00', clause: null, kept: '0.00', termsKept: '0.00' },
    })
    expect(
      screen.getByText(
        'No refund terms for Lekki Pearl. The full amount received would be refunded.',
      ),
    ).toBeVisible()
  })
})

describe('opening Change deduction alone', () => {
  it('changes nothing: no "Changed", no note asked, no override sent', async () => {
    api.end.mockResolvedValue({
      subscription: tunde,
      outcome: 'sent_for_approval',
      notice: 'Sent to Aisha Bello for approval',
      requestId: '01900000-0000-7000-8000-0000000000f1',
    })
    open()
    await user().type(screen.getByLabelText(/^Why\?/), 'Unreachable since October')
    await user().click(screen.getByRole('button', { name: 'Change deduction' }))
    await waitFor(() => expect(screen.getByLabelText('Amount to keep')).toHaveFocus())
    expect(screen.getByRole('region', { name: 'Refund' })).toHaveTextContent(
      'Clause 9.2 · 15% kept',
    )
    expect(screen.getByRole('button', { name: 'Use the terms' })).toBeVisible()
    await user().click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(api.end).toHaveBeenCalledWith(expect.objectContaining({ keptOverride: null }))
  })
})

describe('what blocks ending', () => {
  it('says plainly when the rule leaves nobody to approve, with the button off', () => {
    open(defaultQuote, tunde, 'owner', {
      ...chain,
      blocked: 'Nobody else can approve this in Lekki Partners. Add a Finance member first.',
    })
    expect(
      screen.getByText(
        'Nobody else can approve this in Lekki Partners. Add a Finance member first.',
      ),
    ).toBeVisible()
    expect(screen.queryByText(/Something went wrong/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
  })

  it('replaces the button with the sentence and the receipt to open', () => {
    open(
      {
        ...defaultQuote,
        can: { atOnce: false, needsApproval: false },
        blockers: [
          {
            reason: 'cash_held',
            message:
              '₦6,000,000.00 is held for AML review on this sale (RCT-0040). Clear it or reverse it before ending the sale.',
            receiptId: '01900000-0000-7000-8000-0000000000e9',
            requestId: null,
          },
        ],
      },
      tunde,
      'finance',
    )
    expect(screen.getByText(/is held for AML review on this sale \(RCT-0040\)/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open receipt' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Keep sale' })).toBeEnabled()
    // Read-only below the sentence: the form is there for reference.
    expect(screen.getByRole('radio', { name: 'Missed payments' })).toBeDisabled()
    expect(screen.getByLabelText(/^Why\?/)).toBeDisabled()
  })
})

describe('a new schedule waiting', () => {
  const waiting = {
    reason: 'reschedule_waiting' as const,
    message: 'A new schedule is waiting for approval on SUB-0098. Decide it first.',
    receiptId: null,
    requestId: '01900000-0000-7000-8000-0000000000f2',
  }
  const blocked = {
    ...defaultQuote,
    can: { atOnce: false, needsApproval: false },
    blockers: [waiting],
  }
  const asked = (isOwn: boolean) => ({
    ...tunde,
    pendingReschedule: {
      requestId: waiting.requestId,
      waitingFor: 'Finance',
      isOwn,
      requestedAt: '2026-12-20T09:00:00.000Z',
      askedBy: 'Grace Umeh',
    },
  })

  it('says so with only Keep sale, and Open Approvals for whoever asked', () => {
    open(blocked, asked(true), 'sales')
    expect(screen.getByText(waiting.message)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Approvals' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Keep sale' })).toBeEnabled()
  })

  it('opens Approvals for an approver too', () => {
    open(blocked, asked(false), 'finance')
    expect(screen.getByRole('link', { name: 'Open Approvals' })).toBeVisible()
  })

  it('gives someone else in Sales only the sentence', () => {
    open(blocked, asked(false), 'sales')
    expect(screen.getByText(waiting.message)).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Open Approvals' })).toBeNull()
  })
})

describe('Cancel subscription with nothing received', () => {
  it('confirms that it can’t be undone, then cancels at once', async () => {
    const yusuf = subscriptionFixture({
      number: 'SUB-0044',
      status: 'offered',
      unit: { id: '01900000-0000-7000-8000-0000000000c7', number: 'B-07' },
      can: { cancel: true },
    })
    api.end.mockResolvedValue({
      subscription: { ...yusuf, status: 'cancelled' },
      outcome: 'ended',
      notice: 'SUB-0044 cancelled. B-07 is available again.',
      requestId: null,
    })
    const onClose = open(
      {
        ...defaultQuote,
        kind: 'cancelled',
        received: '0.00',
        receivedNgn: '0.00',
        receiptCount: 0,
        quote: null,
        can: { atOnce: true, needsApproval: false },
        effects: ['B-07 becomes available.', 'Letters are marked void.'],
      },
      yusuf,
    )
    expect(screen.queryByRole('region', { name: 'Refund' })).toBeNull()
    expect(screen.getByText('Nothing has been received, so this takes effect at once.'))
    await user().click(screen.getByRole('radio', { name: 'Offer withdrawn' }))
    await user().type(screen.getByLabelText(/^Why\?/), 'Unit withdrawn by the MD')
    await user().click(screen.getByRole('button', { name: 'Cancel subscription' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Cancel SUB-0044?' })
    expect(confirm).toHaveTextContent(
      "B-07 becomes available and the letter of offer is marked void. This can't be undone.",
    )
    await user().click(within(confirm).getByRole('button', { name: 'Cancel subscription' }))
    expect(api.end.mock.calls[0]?.[0]).toMatchObject({
      kind: 'cancelled',
      reason: 'offer_withdrawn',
      expectedReceived: '0.00',
    })
    expect(toast.success).toHaveBeenCalledWith('SUB-0044 cancelled. B-07 is available again.')
    expect(onClose).toHaveBeenCalled()
  })
})
