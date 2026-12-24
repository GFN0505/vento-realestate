import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReminderPreview, ReminderPreviewItem } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { SendReminderSheet } from './send-reminder-sheet'

const api = vi.hoisted(() => ({ send: vi.fn() }))
const financeApi = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: { ...real.client, sales: { reminders: api }, finance: { reminders: financeApi } },
  }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
// The sheet reads the Lagos hour as it opens: 10:00 unless a test says otherwise.
const lagos = (time: string) => new Date(`2026-12-15T${time}:00+01:00`)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: lagos('10:00') })
  api.send.mockReset()
  financeApi.send.mockReset()
  toast.success.mockReset()
})
afterEach(() => vi.useRealTimers())

const id = (n: number) => `01900000-0000-7000-8000-00000000000${n}`

const item = (n: number, patch: Partial<ReminderPreviewItem> = {}): ReminderPreviewItem => ({
  subscriptionId: id(n),
  number: `SUB-009${n}`,
  buyerName: 'Tunde Bakare',
  maskedEmail: 't•••@example.com',
  subject: 'Instalments overdue for Unit C-09',
  lines: ['Hello Tunde,', 'Instalments 6 to 8 of ₦12,600,000.00 were due on 1 Oct 2026.'],
  skip: null,
  promiseOn: null,
  ...patch,
})

function open(items: ReminderPreviewItem[], onSent = vi.fn(), via: 'sales' | 'finance' = 'sales') {
  const ids = items.map((i) => i.subscriptionId)
  const key = { input: { subscriptionIds: ids } }
  renderWithMe(
    <SendReminderSheet open subscriptionIds={ids} onSent={onSent} onClose={vi.fn()} via={via} />,
    testMe(via === 'finance' ? 'finance' : 'sales'),
    undefined,
    (qc) =>
      qc.setQueryData(
        via === 'finance'
          ? orpc.finance.reminders.preview.queryKey(key)
          : orpc.sales.reminders.preview.queryKey(key),
        { items } satisfies ReminderPreview,
      ),
  )
  return onSent
}

describe('Send reminder', () => {
  it('shows each email exactly as it would go, and sends with one key', async () => {
    api.send.mockResolvedValue({ sent: 1, failed: 0, unknown: 0, skipped: [] })
    const onSent = open([item(1)])
    const card = screen.getByRole('article', { name: 'Reminder to Tunde Bakare' })
    expect(within(card).getByText('t•••@example.com')).toBeVisible()
    expect(within(card).getByText('Instalments overdue for Unit C-09')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 reminder' }))
    expect(api.send).toHaveBeenCalledWith({
      subscriptionIds: [id(1)],
      requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
    expect(toast.success).toHaveBeenCalledWith('Reminder sent to Tunde Bakare', expect.anything())
    expect(onSent).toHaveBeenCalled()
  })

  it('says each skip in plain words and counts only what goes', () => {
    open([
      item(1),
      item(2, { buyerName: 'Ada Obi', skip: 'paused_by_finance', subject: null, lines: [] }),
      item(3, { buyerName: 'Femi Adebayo', skip: 'failed_today', subject: null, lines: [] }),
      item(4, { buyerName: 'Kelechi Nwosu', skip: 'no_email', maskedEmail: null, subject: null }),
    ])
    expect(screen.getByText('Paused by finance')).toBeVisible()
    expect(screen.getByText('Today’s reminder couldn’t be sent')).toBeVisible()
    // Said once, by the badge: the address line has no "No email on file" of its own.
    expect(screen.getAllByText('No email on file')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Send 1 reminder' })).toBeEnabled()
  })

  it('turns Send off when every buyer is skipped', () => {
    open([item(1, { skip: 'reminded_today', subject: null, lines: [] })])
    expect(screen.getByText('Reminded today already')).toBeVisible()
    expect(screen.getByText('Nothing to send: every buyer here is skipped.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Send reminders' })).toBeDisabled()
  })

  it('says quiet hours up front in amber, and holds Send until 8am', () => {
    vi.setSystemTime(lagos('21:00'))
    open([item(1)])
    expect(screen.getByRole('status')).toHaveTextContent(
      'Reminders aren’t sent between 8pm and 8am Lagos time. Send them after 8am.',
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send 1 reminder (after 8am)' })).toBeDisabled()
  })

  it('turns the server’s quiet hours answer into the same notice', async () => {
    api.send.mockRejectedValueOnce(
      new ORPCError('CONFLICT', { message: 'quiet', data: { reason: 'quiet_hours' } }),
    )
    const onSent = open([item(1)])
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 reminder' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Send them after 8am.')
    expect(screen.getByRole('button', { name: 'Send 1 reminder (after 8am)' })).toBeDisabled()
    expect(onSent).not.toHaveBeenCalled()
  })

  it('keeps the sheet open after a failure, and retries with the same key', async () => {
    api.send
      .mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }))
      .mockResolvedValueOnce({ sent: 1, failed: 0, unknown: 0, skipped: [] })
    const onSent = open([item(1)])
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 reminder' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(onSent).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 reminder' }))
    const [first, second] = api.send.mock.calls.map(([input]) => input.requestKey)
    expect(second).toBe(first)
    expect(onSent).toHaveBeenCalled()
  })

  it('shows a promise on a card that will go, and not on a skipped one', () => {
    open([
      item(1, { promiseOn: '2026-12-15' }),
      item(2, { buyerName: 'Ada Obi', promiseOn: '2026-12-16', skip: 'paused_by_finance' }),
    ])
    expect(
      screen.getByText('Tunde promised to pay on 15 Dec. This reminder will still go.'),
    ).toBeVisible()
    expect(screen.queryByText(/Ada promised/)).toBeNull()
  })

  it('sends through Finance’s procedures from Buyers who owe, never Sales’', async () => {
    financeApi.send.mockResolvedValue({ sent: 1, failed: 0, unknown: 0, skipped: [] })
    const onSent = open([item(1)], vi.fn(), 'finance')
    expect(screen.getByRole('article', { name: 'Reminder to Tunde Bakare' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 reminder' }))
    expect(financeApi.send).toHaveBeenCalledWith({
      subscriptionIds: [id(1)],
      requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
    expect(api.send).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('Reminder sent to Tunde Bakare', expect.anything())
    expect(onSent).toHaveBeenCalled()
  })
})
