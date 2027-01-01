import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { NoticeSheet } from './notice-sheet'
import { noticeItem } from './transfers.fixture'

/*
 * Someone else answered the notice while Not in the bank was open. The notice reads again and
 * the form goes (it is no longer waiting), so the words saying why must outlive the form. The
 * query key is the real one, so the form's own invalidation refetches, as in the app.
 */

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
const api = vi.hoisted(() => ({ item: vi.fn(), closeTransferNotice: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { payments: api } }
})
vi.mock('./transfers-queries', async () => {
  const { orpc } = await import('@/lib/orpc')
  return {
    noticeQuery: (id: string) => ({
      queryKey: orpc.payments.transferNotice.queryKey({ input: { id } }),
      queryFn: () => api.item(),
      retry: false,
    }),
  }
})
vi.mock('./notice-lines', () => ({ NoticeLines: () => null }))

holdNetwork()

const WORDS = 'This transfer notice for SUB-0142 was already closed. Refresh to see what happened.'

describe('Not in the bank after someone else answered', () => {
  it('still says so once the notice has read again', async () => {
    api.item
      .mockResolvedValueOnce(noticeItem())
      .mockResolvedValue(noticeItem({ status: 'not_seen', reason: 'not_in_account' }))
    api.closeTransferNotice.mockRejectedValue(
      new ORPCError('CONFLICT', { message: WORDS, data: { reason: 'already_closed' } }),
    )
    const nothing = () => {}
    renderWithMe(
      <NoticeSheet
        id={noticeItem().id}
        marking
        onRecord={nothing}
        onNotInBank={nothing}
        onBack={nothing}
        onClose={nothing}
      />,
      testMe('finance'),
    )
    await userEvent.click(await screen.findByRole('radio', { name: "The date doesn't match" }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark not in the bank' }))
    await waitFor(() => expect(screen.queryByRole('radio')).toBeNull())
    expect(screen.getByText(WORDS)).toBeVisible()
  })
})
