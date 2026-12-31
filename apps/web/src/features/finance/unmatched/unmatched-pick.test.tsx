import type { QueryClient } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useSyncExternalStore } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { companySalesInput } from './match-source'
import { itemFixture, listFixture, rowFixture, VG } from './unmatched.fixture'
import { UnmatchedPage } from './unmatched-page'

// Picking a sale goes through the page's address (`?sale=`), so these run the page with an
// address that really changes, not a navigate spy.

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
  useNavigate: () => vi.fn(),
}))
const address = vi.hoisted(() => {
  const state = { search: {} as Record<string, unknown>, listeners: new Set<() => void>() }
  return {
    state,
    navigate: ({
      search,
    }: {
      search: (prev: Record<string, unknown>) => Record<string, unknown>
    }) => {
      state.search = search(state.search)
      for (const listener of state.listeners) listener()
    },
  }
})
vi.mock('./unmatched-route', () => ({
  unmatchedRoute: {
    useSearch: () =>
      useSyncExternalStore(
        (listener) => {
          address.state.listeners.add(listener)
          return () => address.state.listeners.delete(listener)
        },
        () => address.state.search,
      ),
    useNavigate: () => address.navigate,
  },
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
  useMediaQuery: (q: string) => q !== 'phone',
}))
vi.mock('./unmatched-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./unmatched-queries')>()),
  unmatchedListQuery: () => ({
    queryKey: ['unmatched'],
    queryFn: () => listFixture([rowFixture(1)]),
  }),
  unmatchedItemQuery: (id: string) => ({
    queryKey: ['unmatched-item', id],
    queryFn: () => itemFixture(rowFixture(1)),
  }),
  matchPreviewQuery: (id: string, sale: string) => ({
    queryKey: ['match-preview', id, sale],
    queryFn: () => new Promise(() => {}),
  }),
}))

holdNetwork()
beforeEach(() => {
  address.state.search = {}
})

const SALE = '0190a0c0-0000-7000-8000-000000000302'
const found = (qc: QueryClient) =>
  qc.setQueryData(
    orpc.finance.receipts.subscriptions.queryOptions({
      input: companySalesInput('KELECHI OBI', VG),
    }).queryKey,
    {
      items: [
        {
          id: SALE,
          number: 'SUB-0142',
          buyerName: 'Adaeze Okonkwo',
          unitNumber: 'C-09',
          projectName: 'Victoria Gardens',
          entityName: 'Victoria Gardens Dev. Ltd',
          currency: 'NGN' as const,
          balance: '12000000.00',
        },
      ],
    },
  )

describe('Picking a sale beside the list', () => {
  it('works on the first payment, which is shown before any row is clicked', async () => {
    renderWithMe(<UnmatchedPage />, testMe('finance'), undefined, found)
    await userEvent.click(await screen.findByRole('button', { name: /Adaeze Okonkwo/ }))
    expect(await screen.findByRole('button', { name: /^Change sale/ })).toBeVisible()
  })

  it('works on a payment opened by its row', async () => {
    renderWithMe(<UnmatchedPage />, testMe('finance'), undefined, found)
    await userEvent.click(await screen.findByRole('button', { name: /12 Dec 2026/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Adaeze Okonkwo/ }))
    expect(await screen.findByRole('button', { name: /^Change sale/ })).toBeVisible()
  })
})
