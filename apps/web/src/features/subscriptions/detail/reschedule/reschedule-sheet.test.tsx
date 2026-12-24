import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PreviewApprovalOutput, RescheduleStart } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { subscriptionFixture } from '../subscription.fixture'
import { tundeStart } from './reschedule.fixture'
import { RescheduleSheet } from './reschedule-sheet'
import { balanceInNaira } from './reschedule-values'
import { rescheduleStartQuery } from './use-reschedule'

const api = vi.hoisted(() => ({ request: vi.fn() }))
const net = vi.hoisted(() => ({ online: true }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, sales: { reschedules: { request: api.request } } } }
})
vi.mock('@vento/ui/lib/connection', async (importOriginal) => {
  const real = await importOriginal<typeof import('@vento/ui/lib/connection')>()
  return {
    ...real,
    connection: { ...real.connection, isOnline: () => net.online, reportNetworkFailure: () => {} },
    useOnline: () => net.online,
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
  api.request.mockReset()
  toast.success.mockReset()
  net.online = true
})

const tunde = subscriptionFixture({
  id: tundeStart().subscription.id,
  number: 'SUB-0098',
  buyer: { id: '01900000-0000-7000-8000-0000000000b9', name: 'Tunde Bakare', emailMasked: null },
  project: { id: '01900000-0000-7000-8000-0000000000d9', name: 'Lekki Pearl' },
  unit: { id: '01900000-0000-7000-8000-0000000000c9', number: 'C-09' },
  contractPrice: '72000000.00',
  money: { contractTotal: '72000000.00' },
  can: { reschedule: true },
})

const finance: PreviewApprovalOutput = {
  needed: true,
  chain: 'Needs approval by Finance.',
  policy: '',
  blocked: null,
  proceedsWithoutApprover: false,
  pendingRequestId: null,
}

function open(
  start: RescheduleStart = tundeStart(),
  preview: PreviewApprovalOutput = finance,
  role: 'sales' | 'finance' = 'sales',
  s = tunde,
) {
  const onClose = vi.fn()
  let client: QueryClient | null = null
  renderWithMe(
    <RescheduleSheet open s={s} again={undefined} onClose={onClose} onAgainGone={vi.fn()} />,
    testMe(role),
    undefined,
    (qc) => {
      client = qc
      qc.setQueryData(rescheduleStartQuery(s.id, undefined).queryKey, start)
      qc.setQueryData(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: 'sales.schedule.reschedule',
            subject: { type: 'subscription', id: s.id },
            entityId: s.entityId,
            ngnAmount: balanceInNaira(start),
          },
        }).queryKey,
        preview,
      )
    },
  )
  return Object.assign(onClose, { client: () => client as unknown as QueryClient })
}

const user = () => userEvent.setup()
const months = () => screen.getByLabelText('New months')
const summary = () => screen.getByRole('region', { name: 'Old → new' })
const send = () => screen.getByRole('button', { name: 'Send for approval' })

async function fillTwelveMonths() {
  await user().clear(months())
  await user().type(months(), '12')
  const date = screen.getByLabelText('Next due')
  await user().clear(date)
  await user().type(date, '2027-02-01')
}

describe('Reschedule plan', () => {
  it('opens on the defaults and previews as it’s typed, without a request', async () => {
    open()
    expect(screen.getByText('Tunde Bakare · Lekki Pearl C-09 · 12 months · ₦72,000,000.00'))
    expect(months()).toHaveValue('7')
    expect(screen.getByRole('radio', { name: 'Buyer asked for more time' })).toBeChecked()
    const calls = vi.mocked(fetch).mock.calls.length
    await fillTwelveMonths()
    expect(summary()).toHaveTextContent('Monthly₦4,200,000.00 → ₦2,450,000.00')
    expect(summary()).toHaveTextContent('Ends1 Apr 2027 → 1 Jan 2028')
    expect(summary()).toHaveTextContent('Balance stays₦29,400,000.00')
    expect(screen.getByText('Paid rows stay as they are · ₦42,600,000.00 paid')).toBeVisible()
    expect(
      screen.getByText('₦12,600,000.00 overdue since 1 Oct 2026 moves into the new schedule.'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Show all 12 rows' })).toBeVisible()
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls)
  })

  it('says who approves and sends what it showed', async () => {
    api.request.mockResolvedValue({
      requestId: '01900000-0000-7000-8000-0000000000f1',
      notice: 'Sent to Aisha Bello for approval',
      subscription: tunde,
    })
    const onClose = open()
    expect(
      screen.getByText('Needs approval by Finance. The current schedule stays until then.'),
    ).toBeVisible()
    await fillTwelveMonths()
    await user().type(screen.getByLabelText(/^Why\?/), 'Salary delayed until February')
    await user().click(send())
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 7,
        expectedReceived: '42600000.00',
        months: 12,
        nextDueOn: '2027-02-01',
        reason: 'more_time',
        note: 'Salary delayed until February',
      }),
    )
    expect(toast.success).toHaveBeenCalledWith('Sent to Aisha Bello for approval')
    expect(onClose).toHaveBeenCalled()
  })

  it('asks why at the field and sends nothing', async () => {
    open()
    await user().click(send())
    expect(screen.getByText('Say why, for the approvers.')).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText(/^Why\?/)).toHaveFocus())
    expect(api.request).not.toHaveBeenCalled()
  })

  it('says a month count out of range when the field is left', async () => {
    open()
    await user().clear(months())
    await user().type(months(), '61')
    expect(screen.queryByText('Pick 1 to 60 months.')).toBeNull()
    await user().tab()
    expect(screen.getByText('Pick 1 to 60 months.')).toBeVisible()
  })

  it('tells who reads Why?', () => {
    open()
    expect(
      screen.getByText(
        "Anyone who can see this sale can read this. The buyer can't. Leave out personal details.",
      ),
    ).toBeVisible()
  })
})

describe('when a payment landed', () => {
  it('keeps what was typed, says so and reads the sale again', async () => {
    api.request.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message:
          'A payment landed on SUB-0098 while you were here. Check the new schedule and send for approval.',
        data: { reason: 'schedule_changed' },
      }),
    )
    const sheet = open()
    await fillTwelveMonths()
    await user().type(screen.getByLabelText(/^Why\?/), 'Salary delayed')
    await user().click(send())
    expect(
      await screen.findByText(/A payment landed on SUB-0098 while you were here/),
    ).toBeVisible()
    expect(months()).toHaveValue('12')
    expect(screen.getByLabelText(/^Why\?/)).toHaveValue('Salary delayed')
    const key = rescheduleStartQuery(tunde.id, undefined).queryKey
    expect(sheet.client().getQueryState(key)?.isInvalidated).toBe(true)
    expect(send()).toBeEnabled()
  })
})

describe('what stops it', () => {
  const held = {
    reason: 'cash_held' as const,
    message:
      '₦6,000,000.00 is held for AML review on this sale (RCT-0040). Clear it or reverse it before rescheduling.',
    receiptId: '01900000-0000-7000-8000-0000000000e9',
    requestId: null,
  }

  it('shows the blocker, the current schedule and only Keep schedule', () => {
    open(tundeStart({ blockers: [held] }), finance, 'finance')
    expect(screen.getByText(/is held for AML review on this sale \(RCT-0040\)/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open receipt' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Keep schedule' })).toBeEnabled()
    expect(screen.queryByLabelText('New months')).toBeNull()
    expect(screen.queryByLabelText(/^Why\?/)).toBeNull()
    expect(screen.getByRole('region', { name: 'Current schedule' })).toBeVisible()
  })

  it('links a waiting reversal to Approvals for those who decide it', () => {
    const reversal = {
      reason: 'reversal_waiting' as const,
      message: 'RCT-0040 has a reversal waiting for approval. Decide it first.',
      receiptId: null,
      requestId: '01900000-0000-7000-8000-0000000000f7',
    }
    open(tundeStart({ blockers: [reversal] }), finance, 'finance')
    expect(screen.getByText(reversal.message)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Approvals' })).toBeVisible()
  })

  it.each([
    'Rescheduling a payment plan needs an approval rule for Lekki Pearl Estates Ltd. Ask an owner to add one in Approval rules.',
    'Nobody else can approve this in Lekki Pearl Estates Ltd. Ask an owner to add an approver to the rule.',
  ])('says “%s” with the button off', (blocked) => {
    open(tundeStart(), { ...finance, chain: '', blocked })
    expect(screen.getByText(blocked)).toBeVisible()
    expect(screen.queryByText(/The current schedule stays until then/)).toBeNull()
    expect(send()).toBeDisabled()
  })

  it('keeps the button off while offline, and says what typed stays', () => {
    net.online = false
    open()
    expect(send()).toBeDisabled()
    expect(
      screen.getByText("You're offline. What you typed is kept; send when you're back online."),
    ).toBeVisible()
  })
})
