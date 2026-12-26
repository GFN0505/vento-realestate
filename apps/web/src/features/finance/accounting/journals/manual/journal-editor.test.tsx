import { ORPCError } from '@orpc/client'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { controlReasonLabel, DRAFT_STALE_MESSAGE, type JournalDraft } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { lineAccountsQuery } from '../../lines/line-accounts'
import { ACCOUNTS, BANK, DRAFT_ID, draft, draftLine, PAYABLES, VICTORIA } from './journal.fixture'
import { JournalEditor } from './journal-editor'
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

function open(d: JournalDraft | null = draft(), options: { canApprove?: boolean } = {}) {
  const canApprove = options.canApprove ?? false
  const onCreated = vi.fn()
  renderWithMe(
    <JournalEditor
      draft={d}
      fresh={newJournal(VICTORIA, '2026-12-26')}
      today="2026-12-26"
      startOn="2026-11-30"
      pickCompany={false}
      canApprove={canApprove}
      guard={{ current: null }}
      onClose={vi.fn()}
      onCreated={onCreated}
    />,
    me,
    undefined,
    (qc) =>
      qc.setQueryData(
        lineAccountsQuery(VICTORIA, canApprove).queryKey,
        canApprove ? [...ACCOUNTS, PAYABLES] : ACCOUNTS,
      ),
  )
  return { onCreated }
}

const lineGroup = (n: number) => screen.getByRole('group', { name: `Line ${n}` })

describe('the Manual journal sheet', () => {
  it('shows the balance live as amounts change, and says why Send is off', async () => {
    const user = userEvent.setup()
    open()
    expect(screen.getByText('Debits ₦1,250,000.00 · Credits ₦1,250,000.00')).toBeVisible()
    expect(screen.getByText('Balanced')).toBeVisible()
    const amount = within(lineGroup(1)).getByLabelText('Amount')
    await user.clear(amount)
    await user.type(amount, '1300000')
    expect(screen.getByText('Debits and credits differ by ₦50,000.00.')).toBeVisible()
    const send = screen.getByRole('button', { name: 'Send for approval' })
    expect(send).toHaveAttribute('aria-disabled', 'true')
    expect(send).toHaveAccessibleDescription('Debits and credits differ by ₦50,000.00.')
  })

  it('asks why a control account is used, for someone with Accounting approve', async () => {
    const d = draft({
      lines: [
        draftLine(1, {
          accountId: PAYABLES.id,
          code: '2100',
          accountName: 'Trade payables',
          control: true,
        }),
        draftLine(2, {
          accountId: BANK.id,
          code: '1100-01',
          accountName: 'Wema Bank ··6789',
          side: 'credit',
        }),
      ],
      needsReason: true,
    })
    const user = userEvent.setup()
    open(d, { canApprove: true })
    const reason = screen.getByLabelText(controlReasonLabel('Trade payables'))
    expect(reason).toHaveAccessibleDescription(
      'Trade payables is normally posted by Vento Real Estate. Your approver sees this.',
    )
    await user.click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(reason).toHaveAccessibleDescription('Say why this journal posts to Trade payables.')
    await waitFor(() => expect(reason).toHaveFocus())
    expect(api.save).not.toHaveBeenCalled()
  })

  it('saves at the version it shows and keeps the typing when a line is refused', async () => {
    api.save.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: '1240 Prepayments was archived. Restore it to post to it.',
        data: { reason: 'account_off', position: 1, field: 'account' },
      }),
    )
    const user = userEvent.setup()
    open()
    const description = screen.getByLabelText('Description')
    await user.clear(description)
    await user.type(description, 'Prepaid site insurance, Jan–Jun')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ id: DRAFT_ID, version: 2 }))
    expect(await within(lineGroup(1)).findByText(/was archived/)).toBeVisible()
    expect(description).toHaveValue('Prepaid site insurance, Jan–Jun')
  })

  it('sends nothing for a new journal with empty lines, saying what each needs', async () => {
    const saved = draft({ version: 1 })
    api.save.mockResolvedValue(saved)
    const user = userEvent.setup()
    const { onCreated } = open(null)
    await user.type(screen.getByLabelText('Description'), 'Prepaid site insurance')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    // Nothing typed on the lines yet: each says what it needs, nothing is sent.
    expect(api.save).not.toHaveBeenCalled()
    expect(within(lineGroup(1)).getByText('Pick the account')).toBeVisible()
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('offers Reload when someone else saved the draft meanwhile', async () => {
    api.save.mockRejectedValue(
      new ORPCError('CONFLICT', { message: DRAFT_STALE_MESSAGE, data: { reason: 'stale' } }),
    )
    api.get.mockResolvedValue(draft({ version: 3, description: 'Insurance, as Tunde changed it' }))
    const user = userEvent.setup()
    open()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText(DRAFT_STALE_MESSAGE)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Description')).toHaveValue('Insurance, as Tunde changed it'),
    )
    expect(screen.queryByText(DRAFT_STALE_MESSAGE)).toBeNull()
  })

  it('removes a line with Undo in its place', async () => {
    const user = userEvent.setup()
    open()
    await user.click(within(lineGroup(2)).getByRole('button', { name: 'More for line 2' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Remove line' }))
    expect(screen.queryByRole('group', { name: 'Line 2' })).toBeNull()
    expect(screen.getByText('1100-01 Wema Bank ··6789 removed.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(lineGroup(2)).toBeVisible()
  })

  it('says what Send still needs on pressing it, with focus on the first line missing it', async () => {
    const user = userEvent.setup()
    open(null)
    expect(screen.getByText('Add an account and amount on two lines.')).toBeVisible()
    await user.type(screen.getByLabelText('Description'), 'Prepaid site insurance{Enter}')
    const account = within(lineGroup(1)).getByRole('combobox', { name: /account/i })
    await waitFor(() => expect(account).toHaveFocus())
    await user.click(screen.getByRole('button', { name: 'Send for approval' }))
    await waitFor(() => expect(account).toHaveFocus())
    expect(account).toHaveAccessibleDescription(/Pick the account/)
    expect(api.save).not.toHaveBeenCalled()
  })

  it('puts focus back on the restored line’s account after Undo', async () => {
    const user = userEvent.setup()
    open()
    await user.click(within(lineGroup(2)).getByRole('button', { name: 'More for line 2' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Remove line' }))
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    const account = within(lineGroup(2)).getByRole('combobox', { name: /account/i })
    await waitFor(() => expect(account).toHaveFocus())
  })
})

describe('when the accounts can’t be read', () => {
  it('says so with Try again', async () => {
    renderWithMe(
      <JournalEditor
        draft={null}
        fresh={newJournal(VICTORIA, '2026-12-26')}
        today="2026-12-26"
        startOn={null}
        pickCompany={false}
        canApprove={false}
        guard={{ current: null }}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
      me,
      undefined,
      (qc) => {
        const key = lineAccountsQuery(VICTORIA).queryKey
        qc.setQueryDefaults(key, { retry: false })
        void qc.prefetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error('down')) })
      },
    )
    expect(await screen.findByText("The accounts couldn't load.")).toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })
})
