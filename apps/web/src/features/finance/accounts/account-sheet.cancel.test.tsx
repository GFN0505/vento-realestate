import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CollectionAccountRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { client } from '@/lib/orpc'
import { renderWithMe } from '@/test/render-with-me'
import { AccountSheet } from './account-sheet'

// B7 review U1: Cancel request inside the bank account sheet cancels the request only. It once
// submitted the sheet's form, saving the account (turning Show on letters off with it).

const cancel = vi.hoisted(() => vi.fn())

vi.mock('@/features/approvals/use-cancel-request', () => ({
  useCancelRequest: () => ({ mutate: cancel, isPending: false }),
}))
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
  useShowPreview: () => ({ loading: false, chain: null, blocked: null }),
}))
vi.mock('@/lib/orpc', async (original) => {
  const actual = await original<typeof import('@/lib/orpc')>()
  return {
    ...actual,
    client: { finance: { collectionAccounts: { create: vi.fn(), update: vi.fn() } } },
  }
})

const waiting: CollectionAccountRow = {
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
  waiting: {
    requestId: '01900000-0000-7000-8000-0000000000c1',
    waitingFor: 'Owner',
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

describe('Cancel request in the bank account sheet', () => {
  it('cancels the request and saves nothing, the sheet staying open', async () => {
    const onClose = vi.fn()
    renderWithMe(
      <AccountSheet target={waiting} entityId={waiting.entityId} onClose={onClose} />,
      testMe('finance'),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(cancel).toHaveBeenCalledWith(waiting.waiting?.requestId)
    expect(client.finance.collectionAccounts.update).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeVisible()
  })
})
