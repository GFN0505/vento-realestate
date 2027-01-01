import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { checksOf, paidTwiceRow } from './paid-twice.fixture'
import { PaidTwiceSheet } from './paid-twice-sheet'

/*
 * Someone else marked the check while this sheet was open. The list reads again and the check
 * leaves it (it is no longer open), so the words saying why must outlive the card. The query key
 * is the real one, so the form's own invalidation refetches, as in the app.
 */

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
const api = vi.hoisted(() => ({ list: vi.fn(), checkPaidTwice: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  const paidTwiceChecks = {
    queryOptions: ({ input }: { input: never }) => ({
      queryKey: real.orpc.payments.paidTwiceChecks.queryKey({ input }),
      queryFn: () => api.list(),
      retry: false,
    }),
  }
  const { account, roles, finance } = real.orpc
  const payments = { key: () => real.orpc.payments.key(), paidTwiceChecks }
  return {
    ...real,
    orpc: { account, roles, finance, payments },
    client: { payments: api },
  }
})

holdNetwork()

const WORDS = 'Someone has already checked this. Refresh to see what they found.'

describe('Paid twice? checked by someone else first', () => {
  it('still says so once the list has read again', async () => {
    api.list.mockResolvedValueOnce(checksOf([paidTwiceRow])).mockResolvedValue(checksOf([]))
    api.checkPaidTwice.mockRejectedValue(
      new ORPCError('CONFLICT', { message: WORDS, data: { reason: 'already_checked' } }),
    )
    renderWithMe(<PaidTwiceSheet open entity={undefined} onClose={() => {}} />, testMe('finance'))
    await userEvent.click(await screen.findByRole('button', { name: 'Mark checked' }))
    await userEvent.click(screen.getByRole('radio', { name: /^The buyer paid twice/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark checked' }))
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull())
    expect(screen.getByText(WORDS)).toBeVisible()
  })
})
