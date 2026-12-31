import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { itemFixture, listFixture, rowFixture } from './unmatched.fixture'
import { UnmatchedPanel } from './unmatched-item'
import { UnmatchedPage } from './unmatched-page'

// Finance slice 13: what became of a payment (matched, closed, left for later, back from a
// reversal), on the list's chips and in its details, and who gets the match panel.

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params = {},
    children,
  }: {
    to: string
    params?: Record<string, string>
    children: ReactNode
  }) => <a href={to.replace(/\{-\$(\w+)\}/, (_m, key: string) => params[key] ?? '')}>{children}</a>,
  useNavigate: () => vi.fn(),
}))
const address = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }))
vi.mock('./unmatched-route', () => ({
  unmatchedRoute: { useSearch: () => address.search, useNavigate: () => address.navigate },
}))
vi.mock('@/lib/overlay-history', () => ({
  useOverlayHistory: () => ({
    opened: () => {},
    replaced: () => {},
    close: (replace: () => void) => replace(),
  }),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
const media = vi.hoisted(() => ({ wide: false }))
vi.mock('@vento/ui/lib/use-media-query', () => ({
  PHONE_QUERY: 'phone',
  useMediaQuery: (q: string) => (q === 'phone' ? false : media.wide),
}))
const read = vi.hoisted(() => ({ list: vi.fn(), item: vi.fn() }))
vi.mock('./unmatched-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./unmatched-queries')>()),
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
  matchPreviewQuery: (id: string, sale: string) => ({
    queryKey: ['match-preview', id, sale],
    queryFn: () => new Promise(() => {}),
  }),
}))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  address.search = {}
  media.wide = false
})

const RCT = { id: '0190a0c0-0000-7000-8000-000000000801', number: 'RCT-0212' }
const AT = '2027-01-02T09:00:00.000Z'
const matched = rowFixture(1, {
  status: 'resolved',
  resolved: { by: 'Aisha Bello', at: AT, receipt: RCT },
})
const closed = rowFixture(2, {
  currency: 'USD',
  amount: '100.00',
  reason: 'currency_not_ngn',
  status: 'dismissed',
  closed: { by: 'Aisha Bello', at: AT, note: 'Refunded on 2 Jan, ref RF-118' },
})
const lastSearch = () => {
  const [{ search, replace }] = address.navigate.mock.calls.at(-1) ?? [{}]
  return { search: search({}), replace }
}

describe('Open, Matched and Closed', () => {
  it('shows the queue by default and moves between the chips as filters', async () => {
    read.list.mockResolvedValue(listFixture([rowFixture(1)]))
    renderWithMe(<UnmatchedPage />, testMe('finance'))
    await screen.findByText('KELECHI OBI')
    expect(screen.getByRole('button', { name: 'Open' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Matched' }))
    expect(lastSearch()).toEqual({
      search: { status: 'resolved', page: undefined, item: undefined, sale: undefined },
      replace: true,
    })
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(lastSearch().search.status).toBeUndefined()
  })

  it('lists matched payments with their receipt and who matched them', async () => {
    address.search = { status: 'resolved' }
    read.list.mockResolvedValue(listFixture([matched]))
    renderWithMe(<UnmatchedPage />, testMe('finance'))
    const row = await screen.findByRole('row', { name: /KELECHI OBI/ })
    expect(within(row).getByText('Matched')).toBeVisible()
    expect(within(row).getByText(/^RCT-0212 · by Aisha Bello · \d+ \w{3} \d{4}$/)).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeVisible()
    expect(read.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'resolved' }))
  })

  it('says what each empty view is for', async () => {
    address.search = { status: 'dismissed' }
    read.list.mockResolvedValue(listFixture([], { naira: '0.00' }))
    renderWithMe(<UnmatchedPage />, testMe('finance'))
    expect(
      await screen.findByText('Nothing closed. Foreign money refunded in Paystack shows here.'),
    ).toBeVisible()
  })

  it('marks a payment left for later in the queue', async () => {
    const left = rowFixture(3, {
      left: { by: 'Aisha Bello', at: AT, note: 'Asked the bank for the sender' },
    })
    read.list.mockResolvedValue(listFixture([left]))
    renderWithMe(<UnmatchedPage />, testMe('finance'))
    expect(
      await screen.findByText(
        /^Paid into an account that isn't a buyer's · left for later by \w+ \w+ · \d+ \w{3} \d{4}$/,
      ),
    ).toBeVisible()
  })
})

describe('A payment’s state in its details', () => {
  it('says who matched it, when, and opens its receipt', async () => {
    read.item.mockResolvedValue(itemFixture(matched))
    renderWithMe(<UnmatchedPanel id={matched.id} match={undefined} />, testMe('finance'))
    expect(await screen.findByText('Matched by Aisha Bello · 2 Jan 2027 · RCT-0212')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open RCT-0212' })).toHaveAttribute(
      'href',
      `/finance/receipts/${RCT.id}`,
    )
    // Nothing left to do: the what-to-do line goes.
    expect(screen.queryByLabelText('What to do')).toBeNull()
  })

  it('says it was closed as refunded in Paystack, with the note', async () => {
    read.item.mockResolvedValue(itemFixture(closed))
    renderWithMe(<UnmatchedPanel id={closed.id} />, testMe('finance'))
    expect(
      await screen.findByText('Closed by Aisha Bello · 2 Jan 2027 · refunded in Paystack'),
    ).toBeVisible()
    expect(screen.getByText('Refunded on 2 Jan, ref RF-118')).toBeVisible()
  })

  it('names a payment back from a reversed receipt', async () => {
    const back = rowFixture(5, { reason: 'receipt_reversed', reasonWords: 'RCT-0207 was reversed' })
    read.item.mockResolvedValue(itemFixture(back))
    renderWithMe(<UnmatchedPanel id={back.id} />, testMe('finance'))
    expect(await screen.findByText('Receipt reversed')).toBeVisible()
  })

  it('gives Finance create the match panel on the page, and Finance view only the facts', async () => {
    media.wide = true
    const one = rowFixture(1)
    read.list.mockResolvedValue(listFixture([one]))
    read.item.mockResolvedValue(itemFixture(one))
    const view = renderWithMe(<UnmatchedPage />, testMe('finance'))
    expect(await screen.findByRole('searchbox', { name: 'Find buyer' })).toBeVisible()
    view.unmount()
    renderWithMe(<UnmatchedPage />, testMe('viewer'))
    expect(await screen.findByText('TRF FRM K OBI/VG C11')).toBeVisible()
    expect(screen.queryByRole('searchbox', { name: 'Find buyer' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Match and issue receipt/ })).toBeNull()
  })
})
