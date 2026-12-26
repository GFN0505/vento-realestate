import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import type { EntryDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { entry } from '../journals.fixture'
import { entryLinesQuery, entryQuery } from '../journals-queries'
import { JOURNAL_ACTION } from '../manual/journal-queries'
import { EntryPage } from './entry-page'
import { reversalSubject } from './send-reversal'

const api = vi.hoisted(() => ({ reverse: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { accounting: { journals: api } } }
})
/** The address: `sheet=reverse` on or off, moved by navigate and by Back. */
const address = vi.hoisted(() => ({ set: (_open: boolean) => {}, backDelay: 0 }))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({
    useNavigate: () => (to: { search: (p: object) => { sheet?: string } }) => {
      address.set(to.search({}).sheet === 'reverse')
      return Promise.resolve()
    },
  }),
  useRouter: () => ({
    history: {
      location: { state: {} },
      // A browser's Back answers later, never in the same tick.
      back: () =>
        address.backDelay
          ? void setTimeout(() => address.set(false), address.backDelay)
          : address.set(false),
    },
  }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-09T09:00:00+01:00') })
  api.reverse.mockReset()
  toast.success.mockReset()
  address.backDelay = 0
})
afterEach(() => {
  vi.useRealTimers()
})

const me = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.ledger', earlyAccess: true },
  ],
})

const manual = (reversal: EntryDetail['reversal'] = { waitingRequestId: null, canReverse: true }) =>
  entry({
    number: 'JE-0231',
    entryDate: '2026-12-12',
    description: 'Prepaid site insurance',
    source: { type: 'manual_journal', event: 'posted', label: 'Manual journal', target: null },
    draftedBy: 'Tunde Ola',
    approvedBy: 'Aisha Bello',
    reversal,
  })
const WAITING = { waitingRequestId: '01900000-0000-7000-8000-0000000000aa', canReverse: false }

function Harness({ id }: { id: string }) {
  const [reversing, setReversing] = useState(true)
  address.set = setReversing
  return <EntryPage id={id} page={1} entity={undefined} reversing={reversing} />
}

function open() {
  const e = manual()
  let client: QueryClient | undefined
  renderWithMe(<Harness id={e.id} />, me, undefined, (qc) => {
    client = qc
    qc.setQueryData(entryQuery(e.id).queryKey, e)
    qc.setQueryData(entryLinesQuery(e.id, 1).queryKey, {
      items: [],
      page: 1,
      pageSize: 100,
      total: 0,
    })
    qc.setQueryData(approvalPreviewQuery(JOURNAL_ACTION, reversalSubject(e.id)).queryKey, {
      needed: true,
      chain: 'Needs approval by Finance or Owner.',
      blocked: null,
      pending: null,
    } as never)
  })
  const queries = () => {
    if (!client) throw new Error('not rendered')
    return client
  }
  return { e, user: userEvent.setup(), queries }
}

const sheet = () => screen.findByRole('dialog', { name: 'Reverse JE-0231?' })
const approval = () => screen.findByRole('dialog', { name: 'Send for approval' })

async function ask(user: UserEvent, why = 'Posted twice by mistake') {
  const s = await sheet()
  await user.type(within(s).getByLabelText('Reason'), why)
  await user.click(within(s).getByRole('button', { name: 'Send for approval' }))
  return approval()
}
async function send(user: UserEvent, why?: string) {
  const a = await ask(user, why)
  await user.click(within(a).getByRole('button', { name: 'Send for approval' }))
}

const refusal = (reason: string, message: string, code = 'CONFLICT') =>
  new ORPCError(code, { message, data: { reason } })
const dropped = () =>
  new ORPCError('SERVICE_UNAVAILABLE', { status: 503, data: { retryAfterSeconds: 0.001 } })

describe('Reverse journal: what is sent', () => {
  it('sends the entry, today and the trimmed reason, with no note when Why? is left as it was', async () => {
    api.reverse.mockReturnValue(new Promise(() => {}))
    const { e, user } = open()
    await send(user, '  Posted twice  ')
    expect(api.reverse).toHaveBeenCalledExactlyOnceWith({
      entryId: e.id,
      on: '2027-01-09',
      reason: 'Posted twice',
    })
  })

  it('sends a changed Why? as the note beside the reason', async () => {
    api.reverse.mockReturnValue(new Promise(() => {}))
    const { user } = open()
    const a = await ask(user)
    const why = within(a).getByLabelText('Why?')
    await user.clear(why)
    await user.type(why, 'Please check the premium refund')
    await user.click(within(a).getByRole('button', { name: 'Send for approval' }))
    expect(api.reverse.mock.calls[0]?.[0]).toMatchObject({
      reason: 'Posted twice by mistake',
      note: 'Please check the premium refund',
    })
  })
})

describe('Reverse journal: where each refusal shows', () => {
  it.each([
    ['date_in_future', 'Pick today or an earlier day.', 'BAD_REQUEST'],
    [
      'before_original',
      "Date the reversal on or after 12 Dec 2026, the journal's date.",
      'BAD_REQUEST',
    ],
    ['books_locked', 'The books are locked through 31 Dec 2026.', 'CONFLICT'],
    ['books_before_start', 'Pick a day after the books started.', 'CONFLICT'],
  ])('%s lands under Date, the cursor there', async (reason, message, code) => {
    api.reverse.mockRejectedValue(refusal(reason, message, code))
    const { user } = open()
    await send(user)
    const s = await sheet()
    const date = within(s).getByLabelText('Date')
    await waitFor(() => expect(date).toHaveFocus())
    expect(date).toHaveAccessibleDescription(message)
    expect(date).toHaveAttribute('aria-invalid', 'true')
    expect(within(s).getByLabelText('Reason')).toHaveValue('Posted twice by mistake')
    expect(within(s).getByRole('button', { name: 'Send for approval' })).toBeEnabled()
    fireEvent.change(date, { target: { value: '2027-01-08' } })
    expect(date).not.toHaveAttribute('aria-invalid')
  })

  it.each([
    ['is_reversal', "JE-0231 reverses another entry, so it can't be reversed."],
    ['already_reversed', 'JE-0231 was already reversed by JE-0240.'],
    ['reversal_waiting', 'A reversal of this journal is waiting for approval.'],
  ])(
    '%s stays on the sheet with Send off, and the entry is read again',
    async (reason, message) => {
      api.reverse.mockRejectedValue(refusal(reason, message))
      const { e, user, queries } = open()
      await send(user)
      const s = await sheet()
      expect(await within(s).findByText(message)).toBeVisible()
      const button = within(s).getByRole('button', { name: 'Send for approval' })
      expect(button).toBeDisabled()
      await user.type(within(s).getByLabelText('Reason'), ' again')
      expect(within(s).getByText(message)).toBeVisible()
      expect(button).toBeDisabled()
      expect(queries().getQueryState(entryQuery(e.id).queryKey)?.fetchStatus).toBe('fetching')
    },
  )

  it.each([
    ['account_off', '1240 Prepayments was archived. Restore it to reverse this journal.'],
    ['account_dimension', '1240 Prepayments now needs a project.'],
    ['control_account', 'Only someone with Accounting approve writes to 2100 Trade payables.'],
    ['books_not_started', "Victoria Gardens' books haven't started."],
  ])('%s is said on the sheet, gone once something is changed', async (reason, message) => {
    api.reverse.mockRejectedValue(refusal(reason, message))
    const { user } = open()
    await send(user)
    const s = await sheet()
    expect(await within(s).findByText(message)).toBeVisible()
    expect(within(s).getByRole('button', { name: 'Send for approval' })).toBeEnabled()
    await user.type(within(s).getByLabelText('Reason'), '.')
    expect(within(s).queryByText(message)).toBeNull()
  })

  it.each([
    ['no_rule', 'No approval rule covers journals. Ask an owner to add one.'],
    ['no_approver', 'Nobody else can approve this. Ask an owner to add an approver.'],
  ])('%s stays in the approval sheet with what was typed', async (reason, message) => {
    api.reverse.mockRejectedValue(refusal(reason, message))
    const { user } = open()
    await send(user)
    const a = await approval()
    expect(await within(a).findByText(message)).toBeVisible()
    expect(within(a).getByLabelText('Why?')).toHaveValue('Posted twice by mistake')
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('Reverse journal: after it is sent', () => {
  it('focuses the waiting banner and takes the ⋯ away', async () => {
    api.reverse.mockResolvedValue({ notice: 'Sent to Aisha for approval', entry: manual(WAITING) })
    const { user } = open()
    await send(user)
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('id', 'entry-reversal-waiting'),
    )
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Sent to Aisha for approval')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Journal actions' })).toBeNull()
  })

  it('reads the entry again when the answer carries none, then focuses the banner', async () => {
    api.reverse.mockResolvedValue({ notice: 'Sent for approval', entry: null })
    const { e, user, queries } = open()
    await send(user)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(queries().getQueryState(entryQuery(e.id).queryKey)?.fetchStatus).toBe('fetching')
    act(() => {
      queries().setQueryData(entryQuery(e.id).queryKey, manual(WAITING))
    })
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('id', 'entry-reversal-waiting'),
    )
  })

  it('counts "a reversal is waiting" heard by a retry as its own request', async () => {
    api.reverse
      .mockRejectedValueOnce(dropped())
      .mockRejectedValueOnce(refusal('reversal_waiting', 'A reversal is waiting.'))
    const { user } = open()
    await send(user)
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith('Reversal sent for approval'),
    )
    expect(api.reverse).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('Reverse journal: closing', () => {
  it('returns focus to ⋯ and keeps what was typed for next time', async () => {
    const { user } = open()
    const s = await sheet()
    await user.type(within(s).getByLabelText('Reason'), 'Half a thought')
    await user.click(within(s).getByRole('button', { name: 'Cancel' }))
    const menu = screen.getByRole('button', { name: 'Journal actions' })
    await waitFor(() => expect(menu).toHaveFocus())
    await user.click(menu)
    await user.click(await screen.findByRole('menuitem', { name: 'Reverse journal' }))
    expect(within(await sheet()).getByLabelText('Reason')).toHaveValue('Half a thought')
    expect(api.reverse).not.toHaveBeenCalled()
  })

  it('returns focus to ⋯ when Back takes longer than a frame to answer', async () => {
    const { user } = open()
    await user.click(within(await sheet()).getByRole('button', { name: 'Cancel' }))
    const menu = screen.getByRole('button', { name: 'Journal actions' })
    await waitFor(() => expect(menu).toHaveFocus())
    await user.click(menu)
    await user.click(await screen.findByRole('menuitem', { name: 'Reverse journal' }))
    await sheet()
    address.backDelay = 80
    await user.click(within(await sheet()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await new Promise((r) => setTimeout(r, 100))
    expect(menu).toHaveFocus()
  })

  it('keeps focus on the page when ⋯ has gone because someone else asked first', async () => {
    api.reverse.mockRejectedValue(refusal('reversal_waiting', 'A reversal is waiting.'))
    const { e, user, queries } = open()
    await send(user)
    const s = await sheet()
    await within(s).findByText('A reversal is waiting.')
    act(() => {
      queries().setQueryData(entryQuery(e.id).queryKey, manual(WAITING))
    })
    await user.click(within(s).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).not.toBe(document.body), { timeout: 1500 })
  })
})
