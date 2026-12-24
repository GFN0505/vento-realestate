import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  type PreviewApprovalOutput,
  RESCHEDULE_BLOCKERS,
  type RescheduleBlockerReason,
  type RescheduleStart,
  type SystemRoleKey,
} from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { subscriptionFixture } from '../subscription.fixture'
import { chidiStart, tundeStart } from './reschedule.fixture'
import { RescheduleSheet } from './reschedule-sheet'
import { balanceInNaira } from './reschedule-values'
import { W } from './reschedule-words'
import { rescheduleStartQuery } from './use-reschedule'

const api = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, sales: { reschedules: { request: api.request } } } }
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
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => {
  api.request.mockReset()
})

const finance: PreviewApprovalOutput = {
  needed: true,
  chain: 'Needs approval by Finance.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

const tunde = subscriptionFixture({
  id: tundeStart().subscription.id,
  number: 'SUB-0098',
  buyer: { id: '01900000-0000-7000-8000-0000000000b9', name: 'Tunde Bakare', emailMasked: null },
  project: { id: '01900000-0000-7000-8000-0000000000d9', name: 'Lekki Pearl' },
  unit: { id: '01900000-0000-7000-8000-0000000000c9', number: 'C-09' },
  contractPrice: '72000000.00',
  can: { reschedule: true },
})

function open(
  start: RescheduleStart = tundeStart(),
  {
    role = 'sales',
    s = tunde,
    again,
  }: { role?: SystemRoleKey; s?: typeof tunde; again?: string } = {},
) {
  let client: QueryClient | null = null
  renderWithMe(
    <RescheduleSheet open s={s} again={again} onClose={vi.fn()} onAgainGone={vi.fn()} />,
    testMe(role),
    undefined,
    (qc) => {
      client = qc
      qc.setQueryData(rescheduleStartQuery(s.id, again).queryKey, start)
      qc.setQueryData(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: 'sales.schedule.reschedule',
            subject: { type: 'subscription', id: s.id },
            entityId: s.entityId,
            ngnAmount: balanceInNaira(start),
          },
        }).queryKey,
        finance,
      )
    },
  )
  return { client: () => client as unknown as QueryClient }
}

const user = () => userEvent.setup()
const months = () => screen.getByLabelText('New months')
const date = () => screen.getByLabelText('Next due')
const send = () => screen.getByRole('button', { name: 'Send for approval' })

async function type(field: HTMLElement, text: string) {
  await user().clear(field)
  await user().type(field, text)
}

const RECEIPT = '01900000-0000-7000-8000-0000000000e9'
const REQUEST = '01900000-0000-7000-8000-0000000000f7'
const ref = 'SUB-0098'

const blockerCases: {
  reason: RescheduleBlockerReason
  message: string
  receiptId: string | null
  requestId: string | null
  link: string | null
}[] = [
  {
    reason: 'not_active',
    message: W.blockers.notActive(ref),
    receiptId: null,
    requestId: null,
    link: null,
  },
  {
    reason: 'nothing_left',
    message: W.blockers.nothingLeft(ref),
    receiptId: null,
    requestId: null,
    link: null,
  },
  {
    reason: 'only_charges_left',
    message: W.blockers.onlyChargesLeft(ref),
    receiptId: null,
    requestId: null,
    link: null,
  },
  {
    reason: 'deposit_unpaid',
    message: W.blockers.depositUnpaid(ref),
    receiptId: null,
    requestId: null,
    link: null,
  },
  {
    reason: 'cash_held',
    message: W.blockers.cashHeld('6000000.00', 'NGN', 'RCT-0040'),
    receiptId: RECEIPT,
    requestId: null,
    link: 'Open receipt',
  },
  {
    reason: 'reversal_waiting',
    message: W.blockers.reversalWaiting('RCT-0040'),
    receiptId: null,
    requestId: REQUEST,
    link: 'Open Approvals',
  },
  {
    reason: 'end_waiting',
    message: W.blockers.endWaiting('defaulted', ref),
    receiptId: null,
    requestId: REQUEST,
    link: 'Open Approvals',
  },
  {
    reason: 'reschedule_waiting',
    message: W.blockers.rescheduleWaiting(ref),
    receiptId: null,
    requestId: REQUEST,
    link: 'Open Approvals',
  },
]

/** One case's blocker without the link the test expects. */
function plain(reason: RescheduleBlockerReason) {
  const found = blockerCases.find((c) => c.reason === reason)
  if (!found) throw new Error(reason)
  const { link: _link, ...blocker } = found
  return blocker
}

describe('every blocker', () => {
  it('has a case here', () => {
    expect(blockerCases.map((c) => c.reason)).toEqual([...RESCHEDULE_BLOCKERS])
  })

  it.each(blockerCases)(
    'says $reason, shows only the current schedule and keeps only Keep schedule',
    ({ link, ...blocker }) => {
      open(tundeStart({ blockers: [blocker] }), { role: 'finance' })
      expect(screen.getByText(blocker.message)).toBeVisible()
      if (link) expect(screen.getByRole('link', { name: link })).toBeVisible()
      else expect(screen.queryByRole('link')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Keep schedule' })).toBeEnabled()
      // Nothing can be sent, so no fields, preview or Why?: the current rows for reference.
      expect(screen.queryByLabelText('New months')).toBeNull()
      expect(screen.queryByLabelText('Next due')).toBeNull()
      expect(screen.queryByLabelText(/^Why\?/)).toBeNull()
      expect(screen.queryByRole('region', { name: 'Old → new' })).toBeNull()
      expect(screen.getByRole('region', { name: 'Current schedule' })).toBeVisible()
      expect(screen.queryByText(/The current schedule stays until then/)).toBeNull()
    },
  )

  it('shows only the first blocker when several hold', () => {
    const [first, second] = blockerCases.filter((c) => c.link)
    if (!first || !second) throw new Error('fixture')
    open(tundeStart({ blockers: [first, second].map(({ link: _l, ...b }) => b) }), {
      role: 'finance',
    })
    expect(screen.getByText(first.message)).toBeVisible()
    expect(screen.queryByText(second.message)).toBeNull()
  })

  it('gives someone who can neither view receipts nor decide only the sentence', () => {
    const held = plain('reversal_waiting')
    open(tundeStart({ blockers: [held] }), { role: 'viewer' })
    expect(screen.getByText(held.message)).toBeVisible()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('Ask Finance to decide it.')).toBeVisible()
  })

  it('tells Sales who clears held cash when there is no receipt to open', () => {
    open(tundeStart({ blockers: [plain('cash_held')] }), { role: 'sales' })
    expect(screen.queryByRole('link', { name: 'Open receipt' })).toBeNull()
    expect(screen.getByText('Ask Finance to clear or reverse it.')).toBeVisible()
  })

  it('says nothing more where nobody can clear it from here', () => {
    open(tundeStart({ blockers: [plain('nothing_left')] }), { role: 'sales' })
    expect(screen.queryByText(/^Ask Finance/)).toBeNull()
  })

  it('opens Approvals for the one who asked, even without approval rights', () => {
    const waiting = plain('reschedule_waiting')
    const own = {
      ...tunde,
      pendingReschedule: {
        requestId: REQUEST,
        waitingFor: 'Finance',
        isOwn: true,
        requestedAt: '2026-12-20T09:00:00.000Z',
        askedBy: 'Bisi Lawal',
      },
    }
    open(tundeStart({ blockers: [waiting] }), { role: 'sales', s: own })
    expect(screen.getByRole('link', { name: 'Open Approvals' })).toBeVisible()
  })
})

describe('the routing line', () => {
  it('says who approves and that the schedule stays', () => {
    open()
    expect(
      screen.getByText('Needs approval by Finance. The current schedule stays until then.'),
    ).toBeVisible()
    expect(send()).toBeEnabled()
  })

  it('says nothing about routing before the rule has answered', () => {
    const start = tundeStart()
    const s = tunde
    renderWithMe(
      <RescheduleSheet open s={s} again={undefined} onClose={vi.fn()} onAgainGone={vi.fn()} />,
      testMe('sales'),
      undefined,
      (qc) => qc.setQueryData(rescheduleStartQuery(s.id, undefined).queryKey, start),
    )
    expect(screen.queryByText(/The current schedule stays until then/)).toBeNull()
  })
})

describe('a refusal after sending', () => {
  it('keeps what was typed and reads again when an approval is already pending, without a second sentence', async () => {
    api.request.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'A new schedule for SUB-0098 is already waiting for approval.',
        data: { reason: 'approval_pending' },
      }),
    )
    const sheet = open()
    await type(months(), '12')
    await user().type(screen.getByLabelText(/^Why\?/), 'Salary delayed')
    await user().click(send())
    await waitFor(() =>
      expect(
        sheet.client().getQueryState(rescheduleStartQuery(tunde.id, undefined).queryKey)
          ?.isInvalidated,
      ).toBe(true),
    )
    expect(months()).toHaveValue('12')
    expect(screen.getByLabelText(/^Why\?/)).toHaveValue('Salary delayed')
    expect(screen.queryByText(/already waiting for approval/)).toBeNull()
    expect(send()).toBeEnabled()
  })

  it('says a server month refusal at New months', async () => {
    api.request.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: '60 instalments are too small to round. Use fewer months.',
        data: { reason: 'too_small' },
      }),
    )
    open()
    await user().type(screen.getByLabelText(/^Why\?/), 'Salary delayed')
    await user().click(send())
    expect(await screen.findByText(/too small to round/)).toBeVisible()
    await waitFor(() => expect(months()).toHaveFocus())
  })

  it('says a server date refusal at Next due', async () => {
    api.request.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: 'Pick today or a later date.',
        data: { reason: 'next_due_on' },
      }),
    )
    open()
    await user().type(screen.getByLabelText(/^Why\?/), 'Salary delayed')
    await user().click(send())
    expect(await screen.findByText('Pick today or a later date.')).toBeVisible()
    await waitFor(() => expect(date()).toHaveFocus())
  })

  it('says a failure it has no field for in the footer and keeps the form', async () => {
    api.request.mockRejectedValue(new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Boom' }))
    open()
    await type(months(), '12')
    await user().type(screen.getByLabelText(/^Why\?/), 'Salary delayed')
    await user().click(send())
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(months()).toHaveValue('12')
    expect(send()).toBeEnabled()
  })
})

describe('the fields', () => {
  it.each([
    ['0', 'Pick 1 to 60 months.'],
    ['61', 'Pick 1 to 60 months.'],
  ])('says %s months out of range when the field is left', async (typed, message) => {
    open()
    await type(months(), typed)
    await user().tab()
    expect(screen.getByText(message)).toBeVisible()
  })

  it('says an empty month box needs a number when left', async () => {
    open()
    await user().clear(months())
    await user().tab()
    expect(screen.getByText('Pick 1 to 60 months.')).toBeVisible()
  })

  it('keeps the last good preview while the box is empty', async () => {
    open()
    await user().clear(months())
    expect(screen.getByRole('region', { name: 'Old → new' })).toHaveTextContent('Monthly')
    expect(screen.getByRole('region', { name: 'Old → new' })).not.toHaveTextContent('Monthly —')
  })

  it('keeps only digits in New months', async () => {
    open()
    await type(months(), '1a2')
    expect(months()).toHaveValue('12')
  })

  it('says a date before today is past', async () => {
    open()
    await type(date(), '2026-12-19')
    await user().tab()
    expect(screen.getByText('Pick today or a later date.')).toBeVisible()
  })

  it('accepts today', async () => {
    open()
    await type(date(), '2026-12-20')
    await user().tab()
    expect(screen.queryByText('Pick today or a later date.')).toBeNull()
  })

  it('says a date more than twelve months on is too far', async () => {
    open()
    await type(date(), '2028-01-20')
    await user().tab()
    expect(screen.getByText('Pick a date by 20 Dec 2027.')).toBeVisible()
  })

  it('says too many months for a small balance is too small to round', async () => {
    const base = tundeStart()
    const instalment = base.lines.find((l) => l.kind === 'instalment')
    if (!instalment) throw new Error('fixture has instalments')
    const small = tundeStart({
      balance: '50.00',
      received: '21600000.00',
      lines: [...base.lines.slice(0, 1), { ...instalment, amount: '50.00', paid: '0.00' }],
    })
    open(small)
    await type(months(), '60')
    await user().tab()
    expect(
      screen.getByText('60 instalments are too small to round. Use fewer months.'),
    ).toBeVisible()
  })

  it('refuses to send with a bad field, focuses it and sends nothing', async () => {
    open()
    await type(months(), '0')
    await user().type(screen.getByLabelText(/^Why\?/), 'Salary delayed')
    await user().click(send())
    expect(screen.getByText('Pick 1 to 60 months.')).toBeVisible()
    await waitFor(() => expect(months()).toHaveFocus())
    expect(api.request).not.toHaveBeenCalled()
  })

  it('clears a field’s message once it’s edited', async () => {
    open()
    await type(months(), '61')
    await user().tab()
    await user().type(months(), '{Backspace}')
    expect(screen.queryByText('Pick 1 to 60 months.')).toBeNull()
  })

  it('asks for a Why? of at least three characters', async () => {
    open()
    await user().type(screen.getByLabelText(/^Why\?/), 'ab')
    await user().tab()
    expect(screen.getByText('Say why, for the approvers.')).toBeVisible()
  })

  it('sends the chosen reason', async () => {
    api.request.mockResolvedValue({
      requestId: REQUEST,
      notice: 'Sent',
      subscription: tunde,
    })
    open()
    await user().click(screen.getByRole('radio', { name: /Catching up/i }))
    await user().type(screen.getByLabelText(/^Why\?/), 'Bonus in March')
    await user().click(send())
    expect(api.request).toHaveBeenCalledWith(expect.objectContaining({ reason: 'catching_up' }))
  })
})

describe('Ask again', () => {
  const again = {
    months: 12,
    nextDueOn: '2027-02-01',
    reason: 'catching_up',
    note: 'Bonus in March',
  } as const

  it('opens filled from the expired request', () => {
    open(tundeStart({ again: again as never }), { again: REQUEST })
    expect(months()).toHaveValue('12')
    expect(date()).toHaveValue('2027-02-01')
    expect(screen.getByRole('radio', { name: /Catching up/i })).toBeChecked()
    expect(screen.getByLabelText(/^Why\?/)).toHaveValue('Bonus in March')
  })

  it('says at once that a start date that has passed has passed', () => {
    open(tundeStart({ again: { ...again, nextDueOn: '2026-12-01' } as never }), { again: REQUEST })
    expect(screen.getByText('Pick today or a later date.')).toBeVisible()
  })
})

describe('a foreign-currency sale', () => {
  const chidi = subscriptionFixture({
    id: chidiStart().subscription.id,
    number: 'SUB-0101',
    currency: 'GBP',
    contractPrice: '31500.00',
    can: { reschedule: true },
  })

  it('shows the naira beside each new row and the rate once', async () => {
    open(chidiStart(), { s: chidi })
    await type(months(), '8')
    expect(screen.getByText('≈ ₦ at ₦1,960/£, CBN')).toBeVisible()
    const rows = screen.getAllByText(/^≈ ₦/)
    expect(rows.length).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: 'Old → new' })).toHaveTextContent('£19,600.00')
  })

  it('sends the foreign amounts only, never the naira rows', async () => {
    api.request.mockResolvedValue({ requestId: REQUEST, notice: 'Sent', subscription: chidi })
    open(chidiStart(), { s: chidi })
    await user().type(screen.getByLabelText(/^Why\?/), 'Bonus in March')
    await user().click(send())
    const input = api.request.mock.calls[0]?.[0]
    expect(input).toEqual(expect.objectContaining({ expectedReceived: '22400.00' }))
    expect(JSON.stringify(input)).not.toContain('₦')
  })
})

describe('the rows', () => {
  it('folds Now and New at six rows and opens each with Show all', async () => {
    open()
    await type(months(), '12')
    await user().click(screen.getByRole('button', { name: 'Show all 12 rows' }))
    expect(screen.queryByRole('button', { name: 'Show all 12 rows' })).toBeNull()
  })

  it('starts the phone’s current schedule folded and toggles it', async () => {
    open()
    const toggle = screen.getByRole('button', { name: 'Show the current schedule' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user().click(toggle)
    const hide = screen.getByRole('button', { name: 'Hide the current schedule' })
    expect(hide).toHaveAttribute('aria-expanded', 'true')
    await user().click(hide)
    expect(screen.getByRole('button', { name: 'Show the current schedule' })).toBeVisible()
  })

  it('lists the new schedule as a card list for phones, beside the table', () => {
    open()
    expect(screen.getByRole('list', { name: 'New schedule' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'New schedule' })).toBeInTheDocument()
  })
})

describe('the fix-pass details', () => {
  it('says the monthly amount is unchanged rather than “₦X → ₦X”', () => {
    open()
    // Seven months left at ₦4,200,000.00 is the plan's own amount.
    expect(screen.getByRole('region', { name: 'Old → new' })).toHaveTextContent(
      '₦4,200,000.00 · unchanged',
    )
  })

  it('folds the rows again with Show fewer, saying whether they’re open', async () => {
    open()
    await type(months(), '12')
    const all = screen.getByRole('button', { name: 'Show all 12 rows' })
    expect(all).toHaveAttribute('aria-expanded', 'false')
    await user().click(all)
    const fewer = screen.getByRole('button', { name: 'Show fewer' })
    expect(fewer).toHaveAttribute('aria-expanded', 'true')
    expect(fewer).toHaveFocus()
    await user().click(fewer)
    expect(screen.getByRole('button', { name: 'Show all 12 rows' })).toHaveFocus()
  })

  it('reads the next due date back in full', async () => {
    open()
    await type(date(), '2027-02-01')
    expect(screen.getByText(/^1 Feb 2027, then the same day/)).toBeInTheDocument()
  })

  it('keeps a short routing line for phones beside the full one', () => {
    open()
    expect(screen.getByText('Needs approval by Finance.')).toBeInTheDocument()
    expect(screen.getByText(/The current schedule stays until then/)).toBeInTheDocument()
  })

  it('gives the naira under Monthly and Balance on a foreign plan', async () => {
    const chidi = subscriptionFixture({
      id: chidiStart().subscription.id,
      currency: 'GBP',
      can: { reschedule: true },
    })
    open(chidiStart(), { s: chidi })
    await type(months(), '8')
    const summary = screen.getByRole('region', { name: 'Old → new' })
    expect(summary).toHaveTextContent(/Monthly.*≈ ₦/)
    expect(summary).toHaveTextContent(/Balance stays£19,600.00≈ ₦38,416,000/)
  })
})
