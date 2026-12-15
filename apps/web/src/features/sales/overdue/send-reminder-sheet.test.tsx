import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReminderPreview, ReminderPreviewItem } from '@vento/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { testMe } from '@/test/me'
import { renderWithMe } from '@/test/render-with-me'
import { SendReminderSheet } from './send-reminder-sheet'

const api = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, sales: { reminders: api } } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.send.mockReset()
  toast.success.mockReset()
})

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

function open(items: ReminderPreviewItem[], onSent = vi.fn()) {
  const ids = items.map((i) => i.subscriptionId)
  renderWithMe(
    <SendReminderSheet open subscriptionIds={ids} onSent={onSent} onClose={vi.fn()} />,
    testMe('sales'),
    undefined,
    (qc) =>
      qc.setQueryData(orpc.sales.reminders.preview.queryKey({ input: { subscriptionIds: ids } }), {
        items,
      } satisfies ReminderPreview),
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
    expect(screen.getByText('Skipped: no email on file')).toBeVisible()
    expect(screen.getByText('No email on file')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Send 1 reminder' })).toBeEnabled()
  })

  it('turns Send off when every buyer is skipped', () => {
    open([item(1, { skip: 'reminded_today', subject: null, lines: [] })])
    expect(screen.getByText('Reminded today already')).toBeVisible()
    expect(screen.getByText('Nothing to send: every buyer here is skipped.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Send reminders' })).toBeDisabled()
  })

  it('keeps the sheet open with the quiet hours refusal, and retries with the same key', async () => {
    const quiet = 'Reminders aren’t sent between 8pm and 8am Lagos time. Send them after 8am.'
    api.send
      .mockRejectedValueOnce(
        new ORPCError('CONFLICT', { message: quiet, data: { reason: 'quiet_hours' } }),
      )
      .mockResolvedValueOnce({ sent: 1, failed: 0, unknown: 0, skipped: [] })
    const onSent = open([item(1)])
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 reminder' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(quiet)
    expect(onSent).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 reminder' }))
    const [first, second] = api.send.mock.calls.map(([input]) => input.requestKey)
    expect(second).toBe(first)
    expect(onSent).toHaveBeenCalled()
  })
})
