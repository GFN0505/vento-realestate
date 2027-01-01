import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { listOf, noticeItem, noticeRow } from './transfers.fixture'
import { TransfersPage } from './transfers-page'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))
const address = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }))
vi.mock('./transfers-route', () => ({
  transfersRoute: { useSearch: () => address.search, useNavigate: () => address.navigate },
}))
vi.mock('@/lib/overlay-history', () => ({
  useOverlayHistory: () => ({
    opened: () => {},
    replaced: () => {},
    close: (replace: () => void) => replace(),
  }),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
const media = vi.hoisted(() => ({ phone: false }))
vi.mock('@vento/ui/lib/use-media-query', () => ({
  PHONE_QUERY: 'phone',
  useMediaQuery: () => media.phone,
}))
const read = vi.hoisted(() => ({ list: vi.fn(), notice: vi.fn() }))
vi.mock('./transfers-queries', () => ({
  TRANSFERS_PAGE_SIZE: 25,
  transfersListInput: (s: unknown) => s,
  transfersListQuery: (input: unknown) => ({
    queryKey: ['transfers', input],
    queryFn: () => read.list(input),
    retry: false,
  }),
  noticeQuery: (id: string) => ({
    queryKey: ['notice', id],
    queryFn: () => read.notice(id),
    retry: false,
  }),
}))

holdNetwork()
beforeEach(() => {
  read.list.mockReset()
  read.notice.mockReset()
  read.notice.mockReturnValue(new Promise(() => {}))
  address.navigate.mockReset()
  address.search = {}
  media.phone = false
})

const show = () => renderWithMe(<TransfersPage />, testMe('finance'))
const lastSearch = () => {
  const [{ search }] = address.navigate.mock.calls.at(-1) ?? [{}]
  return search({})
}

describe('Transfers to check', () => {
  it('lists each notice with its sale, amount and status; amber once over 3 days', async () => {
    read.list.mockResolvedValue(
      listOf([
        noticeRow(1, { stale: true }),
        noticeRow(2, {
          sentOn: '2026-12-31',
          createdAt: '2026-12-31T08:00:00.000Z',
          shownChanged: true,
        }),
      ]),
    )
    show()
    const old = await screen.findByRole('row', { name: /30 Dec 2026/ })
    expect(within(old).getByText('Waiting over 3 days')).toBeVisible()
    expect(within(old).getByText('SUB-0142 · A-14, Victoria Gardens Phase 2')).toBeVisible()
    expect(within(old).getByText('₦2,479,167.00')).toBeVisible()
    const fresh = screen.getByRole('row', { name: /31 Dec 2026/ })
    expect(within(fresh).getByText('Waiting')).toBeVisible()
    expect(within(fresh).getByText('Shown details changed')).toBeVisible()
  })

  it('opens a notice in the address, and switches views from page 1', async () => {
    read.list.mockResolvedValue(listOf([noticeRow(1)]))
    show()
    await userEvent.click(
      await screen.findByRole('button', { name: '₦2,479,167.00 · 30 Dec 2026 · Adaeze Okonkwo' }),
    )
    expect(lastSearch()).toMatchObject({ item: noticeRow(1).id })
    await userEvent.click(screen.getByRole('button', { name: 'Not in the bank' }))
    expect(lastSearch()).toMatchObject({ status: 'not_seen', page: undefined, item: undefined })
  })

  it('says what the list is for when none wait', async () => {
    read.list.mockResolvedValue(listOf([]))
    show()
    expect(
      await screen.findByText(
        'No transfers to check. Buyers tell you here when they pay into your bank account.',
      ),
    ).toBeVisible()
  })

  it('offers Try again when the list fails', async () => {
    read.list.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(listOf([noticeRow(1)]))
    show()
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('row', { name: /30 Dec 2026/ })).toBeVisible()
  })

  it('reads the view and page the address names, as after a reload', async () => {
    address.search = { status: 'received', page: 2 }
    read.list.mockResolvedValue(listOf([noticeRow(1, { status: 'received' })], 26))
    show()
    expect(await screen.findByRole('button', { name: 'Received' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(read.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'received', page: 2 }))
  })

  it('goes back to page 1 when the address names a page past the end', async () => {
    address.search = { page: 3 }
    read.list.mockResolvedValue(listOf([], 4))
    show()
    await waitFor(() => expect(address.navigate).toHaveBeenCalled())
    expect(lastSearch()).toMatchObject({ page: undefined })
  })

  it('shows cards on a phone', async () => {
    media.phone = true
    read.list.mockResolvedValue(listOf([noticeRow(1)]))
    show()
    expect(
      await screen.findByRole('button', {
        name: /₦2,479,167\.00 · 30 Dec 2026.*Adaeze Okonkwo · SUB-0142/,
      }),
    ).toBeVisible()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('opens the notice, not an empty screen, when Record receipt can’t open from the address', async () => {
    const received = noticeItem({ status: 'received' })
    address.search = { item: received.id, sheet: 'record-receipt' }
    read.list.mockResolvedValue(listOf([noticeRow(1, { status: 'received' })]))
    read.notice.mockResolvedValue(received)
    show()
    // The sheet leaves the address; the notice's own sheet says what became of it.
    await waitFor(() => expect(lastSearch()).toMatchObject({ sheet: undefined }))
    address.search = { item: received.id }
    show()
    expect(await screen.findByRole('dialog', { name: 'Adaeze Okonkwo' })).toBeVisible()
  })
})
