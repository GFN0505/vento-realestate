import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { NoticeSheet } from './notice-sheet'
import { noticeItem } from './transfers.fixture'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
const api = vi.hoisted(() => ({ closeTransferNotice: vi.fn(), transferProof: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { payments: api } }
})
const follow = vi.hoisted(() => vi.fn())
vi.mock('@/lib/pdf-share', () => ({ followLink: follow }))
const read = vi.hoisted(() => ({ item: vi.fn() }))
vi.mock('./transfers-queries', () => ({
  noticeQuery: (id: string) => ({
    queryKey: ['notice', id],
    queryFn: () => read.item(id),
    retry: false,
  }),
}))
vi.mock('./notice-lines', () => ({ NoticeLines: () => null }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  read.item.mockReset()
  api.closeTransferNotice.mockReset()
  api.transferProof.mockReset()
  follow.mockReset()
})

const handlers = () => ({
  onRecord: vi.fn(),
  onNotInBank: vi.fn(),
  onBack: vi.fn(),
  onClose: vi.fn(),
})

function show(role: 'finance' | 'viewer' = 'finance', marking = false, h = handlers()) {
  const n = noticeItem()
  renderWithMe(<NoticeSheet id={n.id} marking={marking} {...h} />, testMe(role))
  return h
}

describe('A transfer notice', () => {
  it('shows what the buyer told us, their reference as they typed it, and the account they saw', async () => {
    read.item.mockResolvedValue(noticeItem({ shownChanged: true }))
    show()
    expect(await screen.findByText('as the buyer typed it')).toBeVisible()
    expect(screen.getByText('FT26364ABC')).toBeVisible()
    expect(screen.getByText('Wema Bank 0123456789')).toBeVisible()
    expect(screen.getByText(/The bank details changed between the buyer seeing them/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
  })

  it("downloads the buyer's bank receipt only when one is held, never showing the link", async () => {
    read.item.mockResolvedValue(noticeItem({ hasFile: true }))
    api.transferProof.mockResolvedValue({
      url: 'https://files.test/x',
      expiresAt: '2027-01-01T00:01:00.000Z',
    })
    show()
    await userEvent.click(await screen.findByRole('button', { name: 'Download' }))
    expect(api.transferProof).toHaveBeenCalledWith({ id: noticeItem().id })
    expect(follow).toHaveBeenCalledWith('https://files.test/x')
    expect(screen.queryByText('https://files.test/x')).toBeNull()
  })

  it('offers Record receipt and Not in the bank to Finance, and neither to a viewer', async () => {
    read.item.mockResolvedValue(noticeItem())
    const h = show()
    await userEvent.click(await screen.findByRole('button', { name: 'Record receipt' }))
    await userEvent.click(screen.getByRole('button', { name: 'Not in the bank' }))
    expect(h.onRecord).toHaveBeenCalled()
    expect(h.onNotInBank).toHaveBeenCalled()
  })

  it('hides the actions from a viewer', async () => {
    read.item.mockResolvedValue(noticeItem())
    show('viewer')
    await screen.findByText('as the buyer typed it')
    expect(screen.queryByRole('button', { name: 'Record receipt' })).toBeNull()
  })

  it('offers only Record receipt on a notice marked not in the bank (found later)', async () => {
    read.item.mockResolvedValue(noticeItem({ status: 'not_seen', reason: 'not_in_account' }))
    show()
    expect(await screen.findByRole('button', { name: 'Record receipt' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Not in the bank' })).toBeNull()
  })
})

describe('A transfer notice that will not load', () => {
  it('offers Try again, then shows it', async () => {
    read.item.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(noticeItem())
    show()
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('as the buyer typed it')).toBeVisible()
  })

  it("says another company's notice isn't here, with nothing to retry", async () => {
    read.item.mockRejectedValue(new ORPCError('NOT_FOUND'))
    show()
    expect(await screen.findByText(/This transfer isn’t here any more/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Record receipt' })).toBeNull()
  })
})

describe('Not in the bank', () => {
  it('needs a reason, then sends it with the note for Finance only', async () => {
    read.item.mockResolvedValue(noticeItem())
    api.closeTransferNotice.mockResolvedValue(noticeItem({ status: 'not_seen' }))
    const h = show('finance', true)
    await userEvent.click(await screen.findByRole('button', { name: 'Mark not in the bank' }))
    expect(screen.getByText('Pick what to tell the buyer')).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: 'Not in our account yet' }))
    await userEvent.type(screen.getByLabelText('Note for Finance (optional)'), 'Checked Wema today')
    await userEvent.click(screen.getByRole('button', { name: 'Mark not in the bank' }))
    expect(api.closeTransferNotice).toHaveBeenCalledWith({
      id: noticeItem().id,
      reason: 'not_in_account',
      note: 'Checked Wema today',
    })
    expect(toast.success).toHaveBeenCalledWith('Marked not in the bank')
    expect(h.onClose).toHaveBeenCalled()
  })

  it('says so when someone else checked it first, keeping the reason picked', async () => {
    read.item.mockResolvedValue(noticeItem())
    api.closeTransferNotice.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Someone has already checked this transfer.',
        data: { reason: 'already_closed' },
      }),
    )
    show('finance', true)
    await userEvent.click(await screen.findByRole('radio', { name: "The date doesn't match" }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark not in the bank' }))
    expect(await screen.findByText('Someone has already checked this transfer.')).toBeVisible()
    expect(screen.getByRole('radio', { name: "The date doesn't match" })).toBeChecked()
  })
})
