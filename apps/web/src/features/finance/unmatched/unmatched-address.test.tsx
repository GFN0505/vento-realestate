import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { itemFixture, listFixture, rowFixture, VG } from './unmatched.fixture'
import { UnmatchedPanel } from './unmatched-item'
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
    replaced: () => {},
    close: (replace: () => void) => replace(),
  }),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('@vento/ui/lib/use-media-query', () => ({
  PHONE_QUERY: 'phone',
  useMediaQuery: () => false,
}))
const read = vi.hoisted(() => ({ list: vi.fn(), item: vi.fn() }))
vi.mock('./unmatched-queries', async (importOriginal) => {
  const real = await importOriginal<typeof import('./unmatched-queries')>()
  return {
    ...real,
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
  }
})

holdNetwork()
beforeEach(() => {
  read.list.mockReset()
  read.item.mockReset()
  address.navigate.mockReset()
  address.search = {}
})

describe("Unmatched money in's address and failures", () => {
  it('reads the top bar’s company, the reason and the page from the address', async () => {
    address.search = { entity: VG, reason: 'sale_closed', page: '2' }
    read.list.mockResolvedValue(listFixture([rowFixture(1)], { total: 26 }))
    renderWithMe(<UnmatchedPage />, testMe('finance'))
    await screen.findByText('KELECHI OBI')
    expect(read.list).toHaveBeenCalledWith({
      page: 2,
      pageSize: 25,
      entityId: VG,
      reason: 'sale_closed',
      status: 'open',
    })
  })

  it('goes back to the first page when the address is past the end', async () => {
    address.search = { page: 9 }
    read.list.mockResolvedValue(listFixture([], { total: 3 }))
    renderWithMe(<UnmatchedPage />, testMe('finance'))
    await waitFor(() => expect(address.navigate).toHaveBeenCalled())
    const [{ search }] = address.navigate.mock.calls[0] ?? [{}]
    expect(search({})).toEqual({ page: undefined, item: undefined, sale: undefined })
    expect(screen.queryByText(/Nothing to match/)).toBeNull()
  })

  it('offers Try again when a payment’s details fail, and reads them again', async () => {
    const row = rowFixture(1)
    read.item.mockRejectedValueOnce(new Error('boom'))
    renderWithMe(<UnmatchedPanel id={row.id} />, testMe('finance'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This payment's details couldn't load.",
    )
    read.item.mockResolvedValue(itemFixture(row))
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('TRF FRM K OBI/VG C11')).toBeVisible()
  })

  it('has no journal link without Accounting, even when the money is posted', async () => {
    const row = rowFixture(1)
    read.item.mockResolvedValue(itemFixture(row, { posted: { entryId: VG } }))
    renderWithMe(<UnmatchedPanel id={row.id} />, testMe('finance'))
    await screen.findByText('TRF FRM K OBI/VG C11')
    expect(screen.queryByRole('link', { name: 'Open journal' })).toBeNull()
  })
})
