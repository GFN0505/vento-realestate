import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ContactHistory } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contactHistoryQuery } from '@/features/sales/overdue/overdue-queries'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ContactHistoryCard } from './contact-history-card'

const api = vi.hoisted(() => ({ removeNote: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, sales: { calls: api } } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => api.removeNote.mockReset())

const sub = '01900000-0000-7000-8000-000000000098'
const grace = { id: '01900000-0000-7000-8000-0000000000a1', name: 'Grace Umeh' }

const call = (
  n: number,
  patch: Partial<Extract<ContactHistory['items'][number], { kind: 'call' }>>,
) => ({
  kind: 'call' as const,
  id: `01900000-0000-7000-8000-00000000010${n}`,
  subscriptionId: sub,
  outcome: 'reached' as const,
  note: null,
  noteRemoved: false,
  promiseOn: null,
  loggedBy: grace,
  createdAt: '2026-12-15T09:00:00Z',
  ...patch,
  hasNote: patch.hasNote ?? Boolean(patch.note),
})

const reminder = {
  kind: 'reminder' as const,
  id: '01900000-0000-7000-8000-000000000100',
  subscriptionId: sub,
  reminderKind: 'automatic' as const,
  status: 'sent' as const,
  sentOn: '2026-12-14',
  sentBy: null,
  createdAt: '2026-12-14T07:00:00Z',
}

function show(history: ContactHistory, canRemoveNote = true) {
  renderWithMe(
    <ContactHistoryCard
      subscriptionId={sub}
      onLogCall={vi.fn()}
      onSendReminder={vi.fn()}
      canRemoveNote={canRemoveNote}
    />,
    testMe('sales'),
    undefined,
    (qc) => qc.setQueryData(contactHistoryQuery(sub).queryKey, history),
  )
}

describe('Calls and reminders', () => {
  it('lists calls and reminders in the order the server gives, with the promise', () => {
    show({
      promiseOn: '2026-12-20',
      items: [call(2, { outcome: 'promised_to_pay', promiseOn: '2026-12-20' }), reminder],
    })
    expect(screen.getByText('Promised to pay on 20 Dec 2026')).toBeVisible()
    const rows = within(screen.getByRole('list', { name: 'Calls and reminders' })).getAllByRole(
      'listitem',
    )
    expect(rows[0]).toHaveTextContent('Called · Promised to pay 20 Dec')
    expect(rows[0]).toHaveTextContent('Grace Umeh · 15 Dec')
    expect(rows[1]).toHaveTextContent('Reminder emailed')
    expect(rows[1]).toHaveTextContent('automatic · 14 Dec')
  })

  it('shows a note as plain text, never as HTML', () => {
    show({ promiseOn: null, items: [call(1, { note: '<b>Pay</b> <img src=x onerror=alert(1)>' })] })
    expect(screen.getByText('<b>Pay</b> <img src=x onerror=alert(1)>')).toBeVisible()
    expect(document.querySelector('b, img')).toBeNull()
  })

  it('removes a note after asking, for Sales edit or Compliance edit only', async () => {
    api.removeNote.mockResolvedValue({})
    show({ promiseOn: null, items: [call(1, { note: 'Called his brother' })] })
    await userEvent.click(screen.getByRole('button', { name: /^Remove note/ }))
    const confirm = screen.getByRole('alertdialog', { name: 'Remove this note?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove note' }))
    expect(api.removeNote).toHaveBeenCalledWith({ callId: call(1, {}).id })
    expect(toast.success).toHaveBeenCalledWith('Note removed', expect.anything())
  })

  it('offers no Remove note without the right, and says a removed note was removed', () => {
    show(
      {
        promiseOn: null,
        items: [call(1, { note: 'Kept' }), call(2, { noteRemoved: true })],
      },
      false,
    )
    expect(screen.queryByRole('button', { name: /^Remove note/ })).toBeNull()
    expect(screen.getByText('Note removed')).toBeVisible()
  })

  it('lets Compliance remove a note it can’t read, and says one is there', async () => {
    api.removeNote.mockResolvedValue({})
    show({ promiseOn: null, items: [call(1, { note: null, hasNote: true })] }, true)
    expect(
      screen.getByText('A note is on this call (only the sales team can read it)'),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /^Remove note/ }))
    const confirm = screen.getByRole('alertdialog', { name: 'Remove this note?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove note' }))
    expect(api.removeNote).toHaveBeenCalledWith({ callId: call(1, {}).id })
  })

  it('says what the card is for when nothing has happened yet', () => {
    show({ promiseOn: null, items: [] })
    expect(
      screen.getByText('No calls or reminders yet. Log a call after you speak to the buyer.'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Log call' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled()
  })
})
