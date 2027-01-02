import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BANK_ACCOUNT_COPY, type CollectionAccountRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { client } from '@/lib/orpc'
import { renderWithMe } from '@/test/render-with-me'
import { AccountSheet } from './account-sheet'

// B7 (decision 0098): what the sheet says and does before a change buyers would see is saved.

// Who approves is answered here (the real query is walked by bank-account-approval.spec.ts).
const preview = vi.hoisted(() => ({
  chain: null as string | null,
  blocked: null as string | null,
}))

// No router here: leaving-with-changes is the sheet's own concern elsewhere, and the banner's
// link to the request is walked in the e2e.
vi.mock('@/features/projects/detail/use-discard', () => ({
  useDiscard: (_dirty: boolean, _guard: unknown, onClose: () => void) => ({
    cancel: onClose,
    saved: () => {},
    dialog: null,
  }),
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/approvals">{children}</a>,
}))

vi.mock('./account-approval', async (original) => ({
  ...(await original<typeof import('./account-approval')>()),
  useShowPreview: (_account: unknown, _entityId: string, change: string | null) => ({
    loading: false,
    chain: change ? preview.chain : null,
    blocked: change ? preview.blocked : null,
  }),
}))

vi.mock('@/lib/orpc', async (original) => {
  const actual = await original<typeof import('@/lib/orpc')>()
  return {
    ...actual,
    client: { finance: { collectionAccounts: { create: vi.fn(), update: vi.fn() } } },
  }
})

const wema: CollectionAccountRow = {
  id: '01900000-0000-7000-8000-0000000000a1',
  entityId: '01900000-0000-7000-8000-0000000000b1',
  entityName: 'Victoria Gardens Dev. Ltd',
  kind: 'bank',
  bankCode: '035',
  bankName: 'Wema Bank',
  accountName: 'Collections',
  accountNumber: '0123456789',
  currency: 'NGN',
  showOnLetters: true,
  archived: false,
  inUse: false,
  version: 1,
  statementMapping: null,
  waiting: null,
}

const waiting: CollectionAccountRow = {
  ...wema,
  waiting: {
    requestId: '01900000-0000-7000-8000-0000000000c1',
    waitingFor: 'Owner',
    requestedBy: 'Tunde Ola',
    requestedAt: '2027-01-02T09:00:00.000Z',
    isOwn: true,
    change: 'changed',
    proposed: {
      bankName: 'Wema Bank',
      accountName: 'Collections',
      accountNumber: '0123456780',
      currency: 'NGN',
    },
  } as CollectionAccountRow['waiting'],
}

function open(account: CollectionAccountRow) {
  renderWithMe(
    <AccountSheet target={account} entityId={account.entityId} onClose={vi.fn()} />,
    testMe('finance'),
  )
}

const retype = async (label: string, value: string) => {
  const field = screen.getByLabelText(label)
  await userEvent.clear(field)
  await userEvent.type(field, value)
}

beforeEach(() => {
  preview.chain = 'Needs approval by Owner.'
  preview.blocked = null
  vi.mocked(client.finance.collectionAccounts.update).mockReset()
})

describe('the bank account sheet and the Owner’s approval', () => {
  it('asks Why? before sending a changed number, and saves nothing until sent', async () => {
    open(wema)
    await retype('Account number', '0123456780')
    expect(await screen.findByText(BANK_ACCOUNT_COPY.needsOwner)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
    expect(await screen.findByLabelText('Why?')).toBeVisible()
    expect(client.finance.collectionAccounts.update).not.toHaveBeenCalled()
  })

  it('shows why it is refused and turns Save off when no rule covers the company', async () => {
    const blocked = 'Ask an owner to add one in Approval rules.'
    preview.chain = null
    preview.blocked = blocked
    open(wema)
    await retype('Account number', '0123456780')
    expect(await screen.findByText(blocked)).toBeVisible()
    expect(screen.getByRole('button', { name: /Save|Send/ })).toBeDisabled()
  })

  it('holds a second change buyers would see while one waits', async () => {
    open(waiting)
    await retype('Account name', 'Deposits')
    expect(await screen.findByText(BANK_ACCOUNT_COPY.alreadyWaiting)).toBeVisible()
    expect(screen.getByRole('button', { name: /Save|Send/ })).toBeDisabled()
  })

  it('says an instant change ends the one waiting', async () => {
    open(waiting)
    await userEvent.click(screen.getByRole('switch'))
    expect(screen.getByText(BANK_ACCOUNT_COPY.endsWaiting)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Save account' })).toBeEnabled()
  })

  it('gives focus back to Send for approval when Why? is closed with Escape', async () => {
    open(wema)
    await retype('Account number', '0123456780')
    const send = screen.getByRole('button', { name: 'Send for approval' })
    await userEvent.click(send)
    await screen.findByLabelText('Why?')
    await userEvent.keyboard('{Escape}')
    await vi.waitFor(() => expect(send).toHaveFocus())
  })
})
