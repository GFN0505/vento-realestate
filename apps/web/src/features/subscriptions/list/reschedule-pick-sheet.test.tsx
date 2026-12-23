import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { PICK_WORDS, ReschedulePickSheet } from './reschedule-pick-sheet'

vi.mock('../subscriptions-route', () => ({
  subscriptionsRoute: { useSearch: () => ({}) },
}))

holdNetwork()

const SALE = '01900000-0000-7000-8000-000000000098'
const input = (q: string | undefined) => ({
  q,
  chip: 'active' as const,
  entityId: undefined,
  projectId: undefined,
  page: 1,
  pageSize: 8,
  sort: 'subscribed' as const,
  dir: 'desc' as const,
})

const onPick = vi.fn()
const onClose = vi.fn()
beforeEach(() => {
  onPick.mockReset()
  onClose.mockReset()
})

function show(seed?: (qc: QueryClient) => void) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(queryClient)
  render(
    <QueryClientProvider client={queryClient}>
      <ReschedulePickSheet open onPick={onPick} onClose={onClose} />
    </QueryClientProvider>,
  )
}

/** Only the fields the picker reads; cast because the list's other totals don't matter here. */
const found = (items: unknown[]) =>
  ({
    items,
    page: 1,
    pageSize: 8,
    total: items.length,
    waitingApproval: 0,
    refundDue: null,
  }) as never

describe('Reschedule plan picker (⌘K away from a sale)', () => {
  it('opens as Reschedule plan and lists the newest active sales before anything is typed', async () => {
    show((qc) =>
      qc.setQueryData(
        orpc.sales.subscriptions.list.queryOptions({ input: input(undefined) }).queryKey,
        found([
          {
            id: SALE,
            number: 'SUB-0098',
            buyer: { name: 'Tunde Bakare' },
            project: { name: 'Lekki Pearl' },
            unit: { number: 'C-09' },
            percentPaid: 35,
          },
        ]),
      ),
    )
    expect(screen.getByRole('heading', { name: 'Reschedule plan' })).toBeVisible()
    expect(screen.getByText(PICK_WORDS.description)).toBeVisible()
    expect(screen.queryByText('Type at least 2 letters or digits.')).toBeNull()
    const list = await screen.findByRole('list', { name: 'Subscriptions found' })
    await userEvent.click(within(list).getByRole('button', { name: /Tunde Bakare/ }))
    expect(onPick).toHaveBeenCalledWith(SALE)
  })

  it('says so when there are no active sales at all', async () => {
    show((qc) =>
      qc.setQueryData(
        orpc.sales.subscriptions.list.queryOptions({ input: input(undefined) }).queryKey,
        found([]),
      ),
    )
    expect(await screen.findByText('No active subscriptions to reschedule.')).toBeVisible()
  })

  it('lists active sales found with how much is paid and picks one', async () => {
    show((qc) =>
      qc.setQueryData(
        orpc.sales.subscriptions.list.queryOptions({ input: input('tunde') }).queryKey,
        found([
          {
            id: SALE,
            number: 'SUB-0098',
            buyer: { name: 'Tunde Bakare' },
            project: { name: 'Lekki Pearl' },
            unit: { number: 'C-09' },
            percentPaid: 35,
          },
        ]),
      ),
    )
    await userEvent.type(screen.getByRole('searchbox', { name: 'Subscription' }), 'tunde')
    const list = await screen.findByRole('list', { name: 'Subscriptions found' })
    expect(within(list).getByText('SUB-0098 · Lekki Pearl C-09')).toBeVisible()
    expect(within(list).getByText('35%')).toBeVisible()
    await userEvent.click(within(list).getByRole('button', { name: /Tunde Bakare/ }))
    expect(onPick).toHaveBeenCalledWith(SALE)
  })

  it('says no active subscription matches when the search finds none', async () => {
    show((qc) =>
      qc.setQueryData(
        orpc.sales.subscriptions.list.queryOptions({ input: input('zzz') }).queryKey,
        found([]),
      ),
    )
    await userEvent.type(screen.getByRole('searchbox', { name: 'Subscription' }), 'zzz')
    expect(await screen.findByText('No active subscription matches “zzz”.')).toBeVisible()
  })

  it('closes on Escape', async () => {
    show()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })
})
