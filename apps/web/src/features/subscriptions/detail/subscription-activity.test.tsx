import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RESCHEDULE_WORDS, type SubscriptionActivityEvent } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { subscriptionFixture } from './subscription.fixture'
import { SubscriptionActivity, subscriptionActivityQuery } from './subscription-activity'

const askAgain = vi.hoisted(() => vi.fn())
vi.mock('./use-ask-again', () => ({ useAskAgain: () => askAgain }))
// The landing itself is tested in use-activity-landing.test.tsx; here, only when it may run.
const landing = vi.hoisted(() => vi.fn())
vi.mock('@/features/sales/use-activity-landing', () => ({ useActivityLanding: landing }))

holdNetwork()
beforeEach(() => {
  askAgain.mockReset()
  landing.mockReset()
})

const ACTION = 'sales.schedule.reschedule' as const
const n = (k: number) => `01900000-0000-7000-8000-0000000002${String(k).padStart(2, '0')}`
const grace = { userId: n(90), name: 'Grace Umeh', kind: 'person' as const }
const aisha = { userId: n(91), name: 'Aisha Bello', kind: 'person' as const }

const event = (
  k: number,
  patch: Partial<SubscriptionActivityEvent>,
): SubscriptionActivityEvent => ({
  id: n(k),
  at: '2026-12-20T09:00:00Z',
  actor: grace,
  action: 'sales.subscription.updated',
  what: 'Changed the subscription',
  changes: [],
  approval: null,
  ...patch,
})

const expired = (k: number, note: string | null) =>
  event(k, {
    action: 'approval.expired',
    actor: aisha,
    what: 'A request expired',
    approval: { requestId: n(50 + k), actionKey: ACTION, note },
  })

const rescheduled = event(1, {
  action: 'sales.schedule.rescheduled',
  actor: aisha,
  what: 'Payment plan rescheduled · 12 months from 1 Feb 2027 · approved by Aisha Bello',
})
const asked = event(2, {
  action: 'sales.schedule.reschedule_requested',
  what: 'Asked to reschedule · 12 months from 1 Feb 2027',
})

function show(
  items: SubscriptionActivityEvent[],
  opts: { total?: number; canReschedule?: boolean; role?: 'sales' | 'viewer' | 'hr' } = {},
) {
  const s = subscriptionFixture({ can: { reschedule: opts.canReschedule ?? true } })
  renderWithMe(<SubscriptionActivity s={s} />, testMe(opts.role ?? 'sales'), undefined, (qc) =>
    qc.setQueryData(subscriptionActivityQuery(s.id).queryKey, {
      pages: [{ items, page: 1, pageSize: 10, total: opts.total ?? items.length }],
      pageParams: [1],
    }),
  )
}

const lines = () => within(screen.getByRole('list', { name: 'Activity' })).getAllByRole('listitem')

describe('Sale Activity', () => {
  it('lets an Ask link land on it once its events are on screen', () => {
    show([event(3, {})])
    expect(landing).toHaveBeenLastCalledWith('subscription-activity', true)
    expect(screen.getByRole('heading', { name: 'Activity' })).toHaveAttribute(
      'id',
      'subscription-activity',
    )
  })

  it('reads a reschedule in the spec’s words and the sale’s other events in their own', () => {
    show([rescheduled, asked, event(3, {})])
    const [first, second, third] = lines()
    expect(first).toHaveTextContent(
      'Payment plan rescheduled · 12 months from 1 Feb 2027 · approved by Aisha Bello',
    )
    expect(second).toHaveTextContent('Reschedule asked by Grace Umeh')
    expect(third).toHaveTextContent('Changed the subscription')
  })

  it('says a request expired once, with the server’s reason and Ask again', async () => {
    show([expired(4, RESCHEDULE_WORDS.expired.paymentLanded)])
    expect(lines()[0]).toHaveTextContent('Reschedule request expired')
    expect(lines()[0]).toHaveTextContent(RESCHEDULE_WORDS.expired.paymentLanded)
    expect(lines()[0]).not.toHaveTextContent('expired: a payment landed')
    await userEvent.click(screen.getByRole('button', { name: 'Ask again' }))
    expect(askAgain).toHaveBeenCalledWith(n(54))
  })

  it('offers Ask again only on the newest reschedule event, and only when the sale can be', () => {
    show([asked, expired(4, RESCHEDULE_WORDS.expired.paymentLanded)])
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull()
  })

  it('offers no Ask again when the sale can’t be rescheduled', () => {
    show([expired(4, RESCHEDULE_WORDS.expired.paymentLanded)], { canReschedule: false })
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull()
  })

  it('never names AML, held cash or a receipt on an expiry they caused', () => {
    show([
      expired(5, RESCHEDULE_WORDS.expired.somethingChanged),
      expired(6, null),
      event(7, {
        action: 'approval.cancelled',
        what: 'Cancelled a request',
        approval: { requestId: n(57), actionKey: ACTION, note: null },
      }),
    ])
    const card = screen.getByRole('region', { name: 'Activity' })
    expect(lines()[0]).toHaveTextContent('Reschedule request expired')
    expect(lines()[0]).toHaveTextContent(RESCHEDULE_WORDS.expired.somethingChanged)
    expect(lines()[2]).toHaveTextContent('Reschedule request cancelled')
    expect(card.textContent).not.toMatch(/AML|held|receipt/i)
  })

  it('shows ten, then Show more', () => {
    show(
      Array.from({ length: 10 }, (_, k) => event(10 + k, {})),
      { total: 14 },
    )
    expect(lines()).toHaveLength(10)
    expect(screen.getByRole('button', { name: 'Show more' })).toBeEnabled()
  })

  it('hides Show more once everything is shown', () => {
    show([event(3, {})])
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('offers a viewer the Activity but never Ask again', () => {
    show([expired(4, RESCHEDULE_WORDS.expired.paymentLanded)], {
      role: 'viewer',
      canReschedule: false,
    })
    expect(lines()[0]).toHaveTextContent('Reschedule request expired')
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull()
  })

  it('shows to everyone who can view the sale', () => {
    show([event(3, {})], { role: 'viewer' })
    expect(screen.getByRole('region', { name: 'Activity' })).toBeVisible()
  })

  it('shows nothing without Sales view', () => {
    show([event(3, {})], { role: 'hr' })
    expect(screen.queryByRole('region', { name: 'Activity' })).toBeNull()
  })

  it('names the approver on an applied reschedule, not the person who asked', () => {
    show([{ ...rescheduled, actor: grace }])
    expect(lines()[0]).toHaveTextContent('Aisha Bello')
    expect(lines()[0]).not.toHaveTextContent('Grace Umeh')
  })

  it('leaves out the voided-rows line a reschedule writes beside its own', () => {
    const voided = event(8, {
      action: 'sales.schedule.voided',
      what: 'Replaced the unpaid rows with a new schedule',
    })
    show([rescheduled, voided])
    expect(lines()).toHaveLength(1)
    expect(screen.queryByText(/Replaced the unpaid rows/)).toBeNull()
  })

  it('lists an event once when Show more brings back one it already had', () => {
    const s = subscriptionFixture({ can: { reschedule: true } })
    renderWithMe(<SubscriptionActivity s={s} />, testMe('sales'), undefined, (qc) =>
      qc.setQueryData(subscriptionActivityQuery(s.id).queryKey, {
        pages: [
          { items: [rescheduled, asked], page: 1, pageSize: 10, total: 3 },
          { items: [asked, event(3, {})], page: 2, pageSize: 10, total: 3 },
        ],
        pageParams: [1, 2],
      }),
    )
    expect(lines()).toHaveLength(3)
  })

  it('reads stored dates and money in words, and drops an empty Other details line', () => {
    show([
      event(9, {
        action: 'sales.schedule.rescheduled',
        actor: aisha,
        what: 'Payment plan rescheduled · 7 months from 11 Jan 2027 · approved by Aisha Bello',
        changes: [
          { label: 'Ends on', before: '2027-04-10', after: '2027-07-11' },
          { label: 'List price', before: null, after: '72000000.00' },
          { label: 'Other details changed', before: null, after: null },
        ],
      }),
    ])
    expect(lines()[0]).toHaveTextContent('Ends on: 10 Apr 2027 → 11 Jul 2027')
    expect(lines()[0]).toHaveTextContent('List price: ₦72,000,000.00')
    expect(lines()[0]).not.toHaveTextContent('Other details changed')
  })
})
