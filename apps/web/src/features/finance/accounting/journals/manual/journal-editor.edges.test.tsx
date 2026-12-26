import { ORPCError } from '@orpc/client'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import {
  COUNTERPARTY_NEEDED_MESSAGE,
  controlReasonLabel,
  DRAFT_STALE_MESSAGE,
  JOURNAL_ALREADY_SENT_MESSAGE,
  type JournalDraft,
  PROJECT_NEEDED_MESSAGE,
  TOTALS_TOO_LARGE_MESSAGE,
} from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { COMPANIES, PARKVIEW } from '../../chart/chart.fixture'
import { lineAccountsQuery } from '../../lines/line-accounts'
import { ACCOUNTS, DRAFT_ID, draft, PAYABLES, VICTORIA } from './journal.fixture'
import { JournalEditor } from './journal-editor'
import { approvalSubject, JOURNAL_ACTION } from './journal-queries'
import { newJournal } from './journal-values'

const api = vi.hoisted(() => ({ save: vi.fn(), send: vi.fn(), discard: vi.fn(), get: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { accounting: { journals: { drafts: api } } } }
})
vi.mock('@tanstack/react-router', () => ({
  useBlocker: () => ({ status: 'idle' }),
  useNavigate: () => vi.fn(),
  Link: () => null,
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  toast.success.mockReset()
})

const me = testMe('finance', { features: [{ key: 'finance.ledger', earlyAccess: true }] })
const PROJECT = { id: '01900000-0000-7000-8000-0000000000f1', name: 'Victoria Gardens Phase 2' }
const WEMA_NAME = '1100-01 Wema Bank ··6789'
/** A server failure the sheet retries at once (1 ms), standing in for a lost answer. */
const dropped = () =>
  new ORPCError('SERVICE_UNAVAILABLE', { status: 503, data: { retryAfterSeconds: 0.001 } })
const refusal = (message: string, data: Record<string, unknown>, code = 'CONFLICT') =>
  new ORPCError(code, { message, data })

function open(d: JournalDraft | null = null, { canApprove = false } = {}) {
  const onClose = vi.fn()
  renderWithMe(
    <JournalEditor
      draft={d}
      fresh={newJournal(VICTORIA, '2026-12-26')}
      today="2026-12-26"
      startOn="2026-11-30"
      pickCompany={false}
      canApprove={canApprove}
      guard={{ current: null }}
      onClose={onClose}
      onCreated={vi.fn()}
    />,
    me,
    undefined,
    (qc) => {
      qc.setQueryData(
        lineAccountsQuery(VICTORIA, canApprove).queryKey,
        canApprove ? [...ACCOUNTS, PAYABLES] : ACCOUNTS,
      )
      qc.setQueryData(entitiesQuery().queryKey, {
        items: COMPANIES,
        page: 1,
        pageSize: 100,
        total: COMPANIES.length,
      } as never)
      qc.setQueryData(
        orpc.projects.options.queryOptions({ input: { entityId: VICTORIA, pageSize: 100 } })
          .queryKey,
        { items: [PROJECT], page: 1, pageSize: 100, total: 1 } as never,
      )
      qc.setQueryData(approvalPreviewQuery(JOURNAL_ACTION, approvalSubject(DRAFT_ID)).queryKey, {
        needed: true,
        chain: 'Needs approval by Finance or Owner.',
        blocked: null,
        pending: null,
      } as never)
    },
  )
  return { onClose }
}

const line = (n: number) => screen.getByRole('group', { name: `Line ${n}` })
const amountOf = (n: number) => within(line(n)).getByLabelText(/^Amount/)

async function pick(user: UserEvent, n: number, account: string) {
  await user.click(within(line(n)).getByRole('combobox', { name: 'Account' }))
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${account}`) }))
}

async function removeLine(user: UserEvent, n: number) {
  await user.click(within(line(n)).getByRole('button', { name: `More for line ${n}` }))
  await user.click(await screen.findByRole('menuitem', { name: 'Remove line' }))
}

/** A balanced new journal: ₦1,250,000.00 of prepayments from Wema, filled by the sheet. */
async function typeInsurance(user: UserEvent) {
  await user.type(screen.getByLabelText('Description'), 'Prepaid site insurance')
  await pick(user, 1, '1240 Prepayments')
  await user.type(amountOf(1), '1250000')
  await pick(user, 2, WEMA_NAME)
}

async function sendFromSheet(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: 'Send for approval' }))
  const sheet = await screen.findByRole('dialog', { name: 'Send for approval' })
  await user.click(within(sheet).getByRole('button', { name: 'Send for approval' }))
}

describe('filling in a journal', () => {
  it('fills the difference on the short side when the second account is picked', async () => {
    const user = userEvent.setup()
    open()
    await typeInsurance(user)
    expect(amountOf(2)).toHaveValue('1,250,000.00')
    expect(within(line(2)).getByRole('radio', { name: 'Credit' })).toBeChecked()
    expect(screen.getByText('Balanced')).toBeVisible()
  })

  it('opens the details with the project asked for, and saves nothing until it is picked', async () => {
    const user = userEvent.setup()
    open()
    await pick(user, 1, '1420 Property under development')
    await user.type(amountOf(1), '5')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    const project = within(line(1)).getByLabelText('Project')
    expect(project).toHaveAccessibleDescription(PROJECT_NEEDED_MESSAGE)
    expect(api.save).not.toHaveBeenCalled()
    // Focus goes to the first problem two frames later (never leave it for the next test).
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveFocus())
  })

  it('asks for the company on the other side on due from related companies, not itself', async () => {
    const user = userEvent.setup()
    open()
    await pick(user, 1, '1710 Due from related companies')
    const other = within(line(1)).getByLabelText('Company on the other side')
    expect(within(other).queryByRole('option', { name: /Victoria Gardens/ })).toBeNull()
    expect(within(other).getByRole('option', { name: /Parkview/ })).toBeVisible()
    await user.type(amountOf(1), '5')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(other).toHaveAccessibleDescription(COUNTERPARTY_NEEDED_MESSAGE)
    expect(api.save).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveFocus())
  })

  it('doesn’t send a company on the other side once the account no longer asks for one', async () => {
    api.save.mockResolvedValue(draft())
    const user = userEvent.setup()
    open()
    await user.type(screen.getByLabelText('Description'), 'Recharge')
    await pick(user, 1, '1710 Due from related companies')
    await user.selectOptions(within(line(1)).getByLabelText('Company on the other side'), PARKVIEW)
    await pick(user, 1, '1240 Prepayments')
    expect(within(line(1)).queryByLabelText('Company on the other side')).toBeNull()
    await user.type(amountOf(1), '5')
    await pick(user, 2, WEMA_NAME)
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(api.save.mock.calls[0]?.[0].lines[0]).not.toHaveProperty('counterpartyEntityId')
  })

  it('takes a foreign line in its currency, dated the journal, and shows the naira', async () => {
    api.save.mockResolvedValue(draft())
    const user = userEvent.setup()
    open()
    await user.type(screen.getByLabelText('Description'), 'Sterling received')
    await pick(user, 1, '1150-01 Zenith Bank')
    await user.type(within(line(1)).getByLabelText('Amount in GBP'), '12600')
    await user.type(within(line(1)).getByLabelText('1 GBP ='), '1960')
    await user.selectOptions(within(line(1)).getByLabelText('Source'), 'cbn_official')
    expect(within(line(1)).getByLabelText('Rate date')).toHaveValue('2026-12-26')
    expect(within(line(1)).getByText('Posts ₦24,696,000.00 in naira')).toBeVisible()
    await pick(user, 2, '1240 Prepayments')
    expect(amountOf(2)).toHaveValue('24,696,000.00')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(api.save.mock.calls[0]?.[0].lines[0]).toMatchObject({
      amount: '12600.00',
      fx: { source: 'cbn_official', date: '2026-12-26' },
    })
  })

  it('offers control accounts only with Accounting approve, and sends the reason typed', async () => {
    api.save.mockResolvedValue(draft())
    const user = userEvent.setup()
    open(null, { canApprove: true })
    await user.type(screen.getByLabelText('Description'), 'Duplicate bill')
    await pick(user, 1, '2100 Trade payables')
    await user.type(amountOf(1), '5')
    await pick(user, 2, WEMA_NAME)
    await user.type(screen.getByLabelText(controlReasonLabel('Trade payables')), 'Billed twice')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(api.save.mock.calls[0]?.[0]).toMatchObject({ reason: 'Billed twice' })
  })

  it('lists no control account without Accounting approve', async () => {
    const user = userEvent.setup()
    open()
    await user.click(within(line(1)).getByRole('combobox', { name: 'Account' }))
    expect(await screen.findByRole('option', { name: /1240 Prepayments/ })).toBeVisible()
    expect(screen.queryByRole('option', { name: /2100 Trade payables/ })).toBeNull()
  })

  it('adds a line on Enter after the last amount, and keeps the only line', async () => {
    const user = userEvent.setup()
    open()
    await user.type(amountOf(2), '5{Enter}')
    const added = within(line(3)).getByRole('combobox', { name: 'Account' })
    await waitFor(() => expect(added).toHaveFocus())
    await removeLine(user, 3)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus())
    await removeLine(user, 2)
    expect(within(line(1)).getByRole('button', { name: 'More for line 1' })).toBeDisabled()
  })

  it('puts focus on Undo each time the last line is removed', async () => {
    const user = userEvent.setup()
    open()
    await user.click(screen.getByRole('button', { name: 'Add line' }))
    const added = within(line(3)).getByRole('combobox', { name: 'Account' })
    await waitFor(() => expect(added).toHaveFocus())
    await removeLine(user, 3)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus())
    await removeLine(user, 2)
    await new Promise((settled) => setTimeout(settled, 100))
    // The menu and its line are gone: focus must not fall back to the page.
    expect(document.activeElement?.textContent).toBe('Undo')
  })

  it('puts a removed line back with everything typed on it', async () => {
    const user = userEvent.setup()
    open(draft())
    await user.click(within(line(1)).getByRole('button', { name: 'More for line 1' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Remove line' }))
    expect(screen.getByText('Debits ₦0.00 · Credits ₦1,250,000.00')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText('Balanced')).toBeVisible()
    expect(amountOf(1)).toHaveValue('1,250,000.00')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })
})

describe('the server’s refusals on the sheet', () => {
  it('counts only the lines sent: a blank line between doesn’t move the words', async () => {
    api.save.mockRejectedValue(
      refusal(
        'This amount is too large.',
        { reason: 'amount_too_large', position: 2, field: 'amount' },
        'BAD_REQUEST',
      ),
    )
    const user = userEvent.setup()
    open()
    await user.type(screen.getByLabelText('Description'), 'Large')
    await pick(user, 1, '1240 Prepayments')
    await user.type(amountOf(1), '5')
    await user.click(screen.getByRole('button', { name: 'Add line' }))
    await pick(user, 3, WEMA_NAME)
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(amountOf(3)).toHaveAccessibleDescription(/This amount is too large/))
    expect(amountOf(1)).not.toHaveAccessibleDescription(/too large/)
  })

  it('says totals too large above the buttons, keeping what was typed', async () => {
    api.save.mockRejectedValue(
      refusal(
        TOTALS_TOO_LARGE_MESSAGE,
        { reason: 'amount_too_large', field: 'amount' },
        'BAD_REQUEST',
      ),
    )
    const user = userEvent.setup()
    open(draft())
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText(TOTALS_TOO_LARGE_MESSAGE)).toBeVisible()
    expect(amountOf(1)).toHaveValue('1,250,000.00')
  })

  it('keeps one client key when a new journal’s save is pressed again after failing', async () => {
    api.save.mockRejectedValue(dropped())
    const user = userEvent.setup()
    open()
    await typeInsurance(user)
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(3))
    api.save.mockReset()
    // The first try had landed with an earlier description: the sheet brings it up to date.
    api.save.mockResolvedValueOnce(draft({ version: 1, description: 'Earlier' }))
    api.save.mockResolvedValueOnce(draft({ version: 2 }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2))
    const [create, change] = api.save.mock.calls.map((c) => c[0])
    expect(create).not.toHaveProperty('id')
    expect(change).toMatchObject({ id: DRAFT_ID, version: 1, clientKey: create.clientKey })
  })

  it('takes a retried change refused as stale as saved when the draft holds it', async () => {
    api.save.mockRejectedValueOnce(dropped())
    api.save.mockRejectedValueOnce(refusal(DRAFT_STALE_MESSAGE, { reason: 'stale' }))
    api.get.mockResolvedValue(draft({ version: 3 }))
    const user = userEvent.setup()
    open(draft())
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Draft saved'))
    expect(screen.queryByText(DRAFT_STALE_MESSAGE)).toBeNull()
  })
})

describe('sending for approval', () => {
  it('takes a send whose first answer was lost as sent, and closes', async () => {
    api.send.mockRejectedValueOnce(dropped())
    api.send.mockRejectedValueOnce(refusal('Waiting.', { reason: 'draft_sent' }))
    api.get.mockResolvedValue(draft({ status: 'sent', version: 3 }))
    const user = userEvent.setup()
    const { onClose } = open(draft())
    await sendFromSheet(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toast.success).toHaveBeenCalledWith(JOURNAL_ALREADY_SENT_MESSAGE)
  })

  it('returns to the line the send was refused on', async () => {
    api.send.mockRejectedValue(
      refusal('1240 Prepayments was archived.', {
        reason: 'account_off',
        position: 1,
        field: 'account',
      }),
    )
    const user = userEvent.setup()
    open(draft())
    await sendFromSheet(user)
    expect(await within(line(1)).findByText('1240 Prepayments was archived.')).toBeVisible()
    expect(screen.queryByRole('dialog', { name: 'Send for approval' })).toBeNull()
  })

  it('keeps the approval sheet open with the words when there is no rule', async () => {
    api.send.mockRejectedValue(refusal('There’s no approval rule.', { reason: 'no_rule' }))
    const user = userEvent.setup()
    const { onClose } = open(draft())
    await sendFromSheet(user)
    const sheet = screen.getByRole('dialog', { name: 'Send for approval' })
    expect(await within(sheet).findByText('There’s no approval rule.')).toBeVisible()
    expect(onClose).not.toHaveBeenCalled()
  })
})

async function askToDiscard(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: 'More actions' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Discard draft' }))
  return screen.findByRole('alertdialog', { name: 'Discard this draft?' })
}

describe('discarding', () => {
  it('asks first, and Cancel keeps the draft', async () => {
    const user = userEvent.setup()
    open(draft())
    const confirm = await askToDiscard(user)
    expect(confirm).toHaveTextContent("It stays in the audit log but can't be sent.")
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(api.discard).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('discards the version shown, then closes', async () => {
    api.discard.mockResolvedValue(draft({ status: 'discarded', version: 3 }))
    const user = userEvent.setup()
    const { onClose } = open(draft())
    const confirm = await askToDiscard(user)
    await user.click(within(confirm).getByRole('button', { name: 'Discard draft' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.discard).toHaveBeenCalledWith({ id: DRAFT_ID, version: 2 })
    expect(toast.success).toHaveBeenCalledWith('Draft discarded')
  })

  it('shows why a discard was refused, not hidden behind the confirm', async () => {
    api.discard.mockRejectedValue(refusal(DRAFT_STALE_MESSAGE, { reason: 'stale' }))
    const user = userEvent.setup()
    open(draft())
    const confirm = await askToDiscard(user)
    await user.click(within(confirm).getByRole('button', { name: 'Discard draft' }))
    await screen.findByText(DRAFT_STALE_MESSAGE)
    // Either the confirm closes and the notice is in front, or the confirm says it itself.
    await new Promise((settled) => setTimeout(settled, 100))
    const confirmText = screen.queryByRole('alertdialog')?.textContent
    expect(confirmText ?? DRAFT_STALE_MESSAGE).toContain(DRAFT_STALE_MESSAGE)
  })
})
