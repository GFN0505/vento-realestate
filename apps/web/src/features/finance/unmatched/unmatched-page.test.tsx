import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { closedRow, itemFixture, listFixture, rowFixture } from './unmatched.fixture'
import { UnmatchedPage } from './unmatched-page'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))
const address = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }))
vi.mock('./unmatched-route', () => ({
  unmatchedRoute: { useSearch: () => address.search, useNavigate: () => address.navigate },
}))
vi.mock('@/lib/overlay-history', () => ({
  useOverlayHistory: () => ({
    opened: () => {},
    close: (replace: () => void) => replace(),
  }),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
const media = vi.hoisted(() => ({ wide: false, phone: false }))
vi.mock('@vento/ui/lib/use-media-query', () => ({
  PHONE_QUERY: 'phone',
  useMediaQuery: (q: string) => (q === 'phone' ? media.phone : media.wide),
}))
const read = vi.hoisted(() => ({ list: vi.fn(), item: vi.fn() }))
vi.mock('./unmatched-queries', () => ({
  UNMATCHED_PAGE_SIZE: 25,
  unmatchedListInput: (s: unknown) => s,
  unmatchedListQuery: (input: unknown) => ({
    queryKey: ['unmatched', input],
    queryFn: () => read.list(input),
    retry: false,
  }),
  unmatchedItemQuery: (id: string) => ({
    queryKey: ['unmatched-item', id],
    queryFn: () => read.item(id),
    retry: false,
  }),
}))

holdNetwork()
beforeEach(() => {
  read.list.mockReset()
  read.item.mockReset()
  address.navigate.mockReset()
  address.search = {}
  media.wide = false
  media.phone = false
})

const show = () => renderWithMe(<UnmatchedPage />, testMe('finance'))
/** The address the last navigation wrote. */
const lastSearch = () => {
  const [{ search, replace }] = address.navigate.mock.calls.at(-1) ?? [{}]
  return { search: search({}), replace }
}

describe('Unmatched money in', () => {
  it('lists each payment with its reason, oldest first, and the count and total', async () => {
    read.list.mockResolvedValue(listFixture([rowFixture(1), closedRow(2)]))
    show()
    expect(await screen.findByText('2 payments · ₦3,100,000.00')).toBeVisible()
    const femi = screen.getByRole('row', { name: /FEMI ADEBAYO/ })
    expect(within(femi).getByText('Sale closed')).toBeVisible()
    expect(within(femi).getByText('SUB-0098 was cancelled')).toBeVisible()
    expect(within(femi).getByText('Femi Adebayo · SUB-0098')).toBeVisible()
    expect(within(femi).getByText('Paystack · Victoria Gardens Dev. Ltd')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Receipts' })).toHaveAttribute(
      'href',
      '/finance/receipts/{-$receiptId}',
    )
  })

  it('says nothing waits when the queue is empty', async () => {
    read.list.mockResolvedValue(listFixture([], { naira: '0.00' }))
    show()
    expect(
      await screen.findByText(
        "Nothing to match. Money that can't be matched for certain waits here.",
      ),
    ).toBeVisible()
  })

  it('filters by reason through the address and offers Show all reasons when none match', async () => {
    address.search = { reason: 'books_locked' }
    read.list.mockResolvedValue(listFixture([], { naira: '0.00' }))
    show()
    expect(await screen.findByText('No payments with this reason.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Month locked' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show all reasons' }))
    expect(lastSearch()).toEqual({
      search: { reason: undefined, page: undefined, item: undefined },
      replace: true,
    })
    await userEvent.click(screen.getByRole('button', { name: 'Sale closed' }))
    expect(lastSearch().search.reason).toBe('sale_closed')
  })

  it('shows Try again when the list fails, and reads it again', async () => {
    read.list.mockRejectedValueOnce(new Error('offline'))
    show()
    expect(
      await screen.findByText(
        "Unmatched money in couldn't load. Check your connection and try again.",
      ),
    ).toBeVisible()
    read.list.mockResolvedValue(listFixture([rowFixture(1)]))
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('KELECHI OBI')).toBeVisible()
  })

  it('pages through the address 25 at a time', async () => {
    read.list.mockResolvedValue(listFixture([rowFixture(1)], { total: 30 }))
    show()
    await screen.findByText('KELECHI OBI')
    await userEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(lastSearch().search).toEqual({ page: 2, item: undefined })
  })

  it('shows the first payment beside the list on a wide screen, and a pick replaces it', async () => {
    media.wide = true
    const one = rowFixture(1)
    const femi = closedRow(2)
    read.list.mockResolvedValue(listFixture([one, femi]))
    read.item.mockImplementation((id: string) =>
      Promise.resolve(itemFixture(id === femi.id ? femi : one)),
    )
    show()
    const panel = await screen.findByRole('region', { name: '₦2,479,167.00 · 12 Dec 2026' })
    expect(await within(panel).findByText(/isn't one of your buyers' own accounts/)).toBeVisible()
    expect(read.item).toHaveBeenCalledWith(one.id)
    await userEvent.click(
      screen.getByRole('button', { name: '12 Dec 2026 · ₦2,479,167.00 · FEMI ADEBAYO' }),
    )
    expect(lastSearch()).toEqual({ search: { item: femi.id }, replace: true })
  })

  it('opens a payment in a sheet below the wide layout', async () => {
    const one = rowFixture(1)
    address.search = { item: one.id }
    read.list.mockResolvedValue(listFixture([one]))
    read.item.mockResolvedValue(itemFixture(one))
    show()
    const sheet = await screen.findByRole('dialog', { name: '₦2,479,167.00 · 12 Dec 2026' })
    expect(within(sheet).getByText('TRF FRM K OBI/VG C11')).toBeVisible()
    await userEvent.click(within(sheet).getAllByRole('button', { name: 'Close' })[0] as HTMLElement)
    expect(lastSearch()).toEqual({ search: { item: undefined }, replace: true })
  })

  it('shows cards on a phone that open the payment', async () => {
    media.phone = true
    const one = rowFixture(1)
    read.list.mockResolvedValue(listFixture([one]))
    show()
    await userEvent.click(
      await screen.findByRole('button', { name: /₦2,479,167.00 · 12 Dec 2026/ }),
    )
    expect(lastSearch().search).toEqual({ item: one.id })
  })
})
